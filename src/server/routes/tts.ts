import { Router, type Request, type Response } from 'express';
import {
  buildCleanDisplayText,
  buildSpokenTtsScript,
  cleanPublicDomain,
} from '../../engine/brandUtils';
import {
  audioAi,
  formatGeminiApiError,
  isQuotaOrRateLimitError,
  isTransientUpstreamError,
  sanitizeTrailerCopy,
  sleepMs,
} from '../clients';
import { resolveActiveWorkspaceFromRequest } from '../dataStore';
import { saveMediaAsset } from '../mediaStore';
import { createIpRateLimiter } from '../security';

export interface WordTimeEntry {
  word: string;
  startMs: number;
  endMs: number;
}

function analyzeWavEnvelope(wavBuffer: Buffer): {
  totalDurationMs: number;
  firstSpeechMs: number;
  lastSpeechMs: number;
} {
  if (wavBuffer.byteLength <= 44 || wavBuffer.toString('ascii', 0, 4) !== 'RIFF') {
    return { totalDurationMs: 28000, firstSpeechMs: 80, lastSpeechMs: 27400 };
  }
  const sampleRate = wavBuffer.readUInt32LE(24) || 24000;
  const channels = wavBuffer.readUInt16LE(22) || 1;
  const bitsPerSample = wavBuffer.readUInt16LE(34) || 16;
  const bytesPerSample = Math.max(2, (bitsPerSample / 8) * channels);

  let dataOffset = 44;
  let dataByteLen = wavBuffer.byteLength - 44;
  for (let pos = 12; pos + 8 <= Math.min(wavBuffer.byteLength, 256); ) {
    const chunkId = wavBuffer.toString('ascii', pos, pos + 4);
    const chunkSize = wavBuffer.readUInt32LE(pos + 4);
    if (chunkId === 'data') {
      dataOffset = pos + 8;
      dataByteLen = Math.min(chunkSize, wavBuffer.byteLength - dataOffset);
      break;
    }
    pos += 8 + chunkSize + (chunkSize % 2);
  }

  const totalSamples = Math.floor(dataByteLen / bytesPerSample);
  const totalDurationMs = Math.max(500, Math.round((totalSamples / sampleRate) * 1000));

  const windowMs = 20;
  const samplesPerWindow = Math.max(1, Math.floor((sampleRate * windowMs) / 1000));
  const rmsWindows: number[] = [];

  for (let s = 0; s < totalSamples; s += samplesPerWindow) {
    const endS = Math.min(totalSamples, s + samplesPerWindow);
    let sumSq = 0;
    for (let i = s; i < endS; i++) {
      const bytePos = dataOffset + i * bytesPerSample;
      if (bytePos + 1 >= wavBuffer.byteLength) break;
      const sample = wavBuffer.readInt16LE(bytePos) / 32768;
      sumSq += sample * sample;
    }
    rmsWindows.push(Math.sqrt(sumSq / Math.max(1, endS - s)));
  }

  const peakRms = rmsWindows.reduce((m, v) => Math.max(m, v), 0.01);
  const speechThreshold = Math.max(0.008, peakRms * 0.08);

  let firstIdx = 0;
  while (firstIdx < rmsWindows.length && rmsWindows[firstIdx] < speechThreshold) {
    firstIdx++;
  }
  let lastIdx = rmsWindows.length - 1;
  while (lastIdx > firstIdx && rmsWindows[lastIdx] < speechThreshold) {
    lastIdx--;
  }

  return {
    totalDurationMs,
    firstSpeechMs: Math.max(20, firstIdx * windowMs),
    lastSpeechMs: Math.min(
      totalDurationMs - 20,
      Math.max((firstIdx + 1) * windowMs, (lastIdx + 1) * windowMs)
    ),
  };
}

function normalizeToken(word: string): string {
  return word.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function alignSceneWordTimestamps(
  scenes: Array<{ id: string; narrationLine: string; plannedDurationSec?: number }>,
  transcribedText: string,
  wavStats: { totalDurationMs: number; firstSpeechMs: number; lastSpeechMs: number },
  targetDurationSec: number,
  minSceneSec = 1.4
): Array<{
  sceneId: string;
  startTimeSec: number;
  durationSec: number;
  jCutLeadMs: number;
  wordTimings: WordTimeEntry[];
}> {
  let rawParsedWords: WordTimeEntry[] = [];
  if (transcribedText) {
    const jsonMatch = transcribedText.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      try {
        const arr = JSON.parse(jsonMatch[0]);
        if (Array.isArray(arr)) {
          rawParsedWords = arr
            .map((item: Record<string, unknown>) => {
              const word = String(item?.word ?? item?.text ?? '').trim();
              const startRaw = Number(
                item?.startMs ?? item?.start_ms ?? Number(item?.start ?? NaN) * 1000
              );
              const endRaw = Number(
                item?.endMs ?? item?.end_ms ?? Number(item?.end ?? NaN) * 1000
              );
              if (!word || !Number.isFinite(startRaw)) return null;
              return {
                word,
                startMs: Math.max(0, Math.round(startRaw)),
                endMs:
                  Number.isFinite(endRaw) && endRaw > startRaw
                    ? Math.round(endRaw)
                    : Math.round(startRaw + 240),
              };
            })
            .filter((x): x is WordTimeEntry => Boolean(x));
        }
      } catch {
        rawParsedWords = [];
      }
    }
  }

  const lastParsedMs = rawParsedWords.length
    ? rawParsedWords[rawParsedWords.length - 1].endMs
    : 0;
  const hasUsableModelTimestamps =
    rawParsedWords.length >= 4 &&
    lastParsedMs > wavStats.totalDurationMs * 0.4 &&
    lastParsedMs <= wavStats.totalDurationMs * 1.4;

  const sceneWordTokens = scenes.map((s) =>
    s.narrationLine
      .split(/\s+/)
      .map((w) => w.trim())
      .filter(Boolean)
  );

  const totalExpectedWords = sceneWordTokens.reduce((acc, list) => acc + list.length, 0);
  if (totalExpectedWords === 0) {
    const evenDur = Number((targetDurationSec / Math.max(1, scenes.length)).toFixed(3));
    return scenes.map((s, idx) => ({
      sceneId: s.id,
      startTimeSec: Number((idx * evenDur).toFixed(3)),
      durationSec: evenDur,
      jCutLeadMs: idx === 0 ? 0 : 180,
      wordTimings: [],
    }));
  }

  const flatItems: Array<{
    sceneIdx: number;
    wordIdx: number;
    word: string;
    weight: number;
    pauseAfterWeight: number;
  }> = [];

  sceneWordTokens.forEach((words, sIdx) => {
    words.forEach((word, wIdx) => {
      const charWeight = Math.max(0.68, Math.min(1.75, word.length / 5.0));
      const isLastInScene = wIdx === words.length - 1;
      const punctPause = isLastInScene
        ? sIdx < scenes.length - 1
          ? 0.92
          : 0.4
        : /[.!?]$/.test(word)
          ? 0.42
          : /[,;:]$/.test(word)
            ? 0.22
            : 0.04;
      flatItems.push({
        sceneIdx: sIdx,
        wordIdx: wIdx,
        word,
        weight: charWeight,
        pauseAfterWeight: punctPause,
      });
    });
  });

  const totalAcousticWeight =
    flatItems.reduce((acc, it) => acc + it.weight + it.pauseAfterWeight, 0) || 1;
  const activeSpeechSpanMs = Math.max(1200, wavStats.lastSpeechMs - wavStats.firstSpeechMs);

  let cursorMs = wavStats.firstSpeechMs;
  let parsedCursor = 0;
  const timedWordsByScene: WordTimeEntry[][] = scenes.map(() => []);

  flatItems.forEach((item) => {
    const acousticWordMs = (item.weight / totalAcousticWeight) * activeSpeechSpanMs;
    const acousticPauseMs = (item.pauseAfterWeight / totalAcousticWeight) * activeSpeechSpanMs;

    let startMs = Math.round(cursorMs);
    let endMs = Math.round(cursorMs + Math.max(85, acousticWordMs));

    if (hasUsableModelTimestamps && parsedCursor < rawParsedWords.length) {
      const targetNorm = normalizeToken(item.word);
      for (
        let look = parsedCursor;
        look < Math.min(rawParsedWords.length, parsedCursor + 4);
        look++
      ) {
        const cand = rawParsedWords[look];
        if (
          normalizeToken(cand.word) === targetNorm &&
          Math.abs(cand.startMs - startMs) < 2200
        ) {
          startMs = Math.max(
            startMs - 450,
            Math.min(wavStats.totalDurationMs - 80, cand.startMs)
          );
          endMs = Math.max(startMs + 85, Math.min(wavStats.totalDurationMs - 20, cand.endMs));
          parsedCursor = look + 1;
          break;
        }
      }
    }

    cursorMs = Math.max(endMs + acousticPauseMs, cursorMs + acousticWordMs + acousticPauseMs);
    timedWordsByScene[item.sceneIdx].push({
      word: item.word,
      startMs,
      endMs,
    });
  });

  let prevEnd = 0;
  for (const list of timedWordsByScene) {
    for (const w of list) {
      if (w.startMs < prevEnd) {
        const dur = Math.max(80, w.endMs - w.startMs);
        w.startMs = prevEnd;
        w.endMs = w.startMs + dur;
      }
      prevEnd = w.endMs + 10;
    }
  }

  const cutTimesSec: number[] = [0];
  for (let i = 0; i < scenes.length; i++) {
    const isLast = i === scenes.length - 1;
    const words = timedWordsByScene[i];
    const startSec = cutTimesSec[i];
    const plannedDur = Math.max(minSceneSec, scenes[i].plannedDurationSec || minSceneSec);
    const voiceEndSec = words.length ? words[words.length - 1].endMs / 1000 : startSec + plannedDur;
    const voiceStartSec = words.length ? words[0].startMs / 1000 : startSec;
    const actualVoiceSpan = Math.max(0.4, voiceEndSec - Math.min(startSec, voiceStartSec));
    const tailPad = isLast ? 1.2 : 0.35;

    let endSec = Math.max(
      startSec + plannedDur,
      startSec + actualVoiceSpan + tailPad,
      voiceEndSec + tailPad
    );
    if (isLast) {
      endSec = Math.max(endSec, wavStats.totalDurationMs / 1000 + 1.2);
    }
    cutTimesSec.push(Number(endSec.toFixed(3)));
  }

  return scenes.map((scene, idx) => {
    const startTimeSec = cutTimesSec[idx];
    const durationSec = Number(
      Math.max(minSceneSec, cutTimesSec[idx + 1] - startTimeSec).toFixed(3)
    );
    return {
      sceneId: scene.id,
      startTimeSec,
      durationSec,
      jCutLeadMs: idx === 0 ? 0 : 120,
      wordTimings: timedWordsByScene[idx],
    };
  });
}

function extractWavPcmPayload(wavBuffer: Buffer): {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  pcm: Buffer;
} {
  if (wavBuffer.byteLength <= 44 || wavBuffer.toString('ascii', 0, 4) !== 'RIFF') {
    return { sampleRate: 24000, channels: 1, bitsPerSample: 16, pcm: Buffer.alloc(0) };
  }
  const sampleRate = wavBuffer.readUInt32LE(24) || 24000;
  const channels = wavBuffer.readUInt16LE(22) || 1;
  const bitsPerSample = wavBuffer.readUInt16LE(34) || 16;
  for (let pos = 12; pos + 8 <= Math.min(wavBuffer.byteLength, 256); ) {
    const chunkId = wavBuffer.toString('ascii', pos, pos + 4);
    const chunkSize = wavBuffer.readUInt32LE(pos + 4);
    if (chunkId === 'data') {
      const start = pos + 8;
      const end = Math.min(wavBuffer.byteLength, start + chunkSize);
      return { sampleRate, channels, bitsPerSample, pcm: wavBuffer.subarray(start, end) };
    }
    pos += 8 + chunkSize + (chunkSize % 2);
  }
  return { sampleRate, channels, bitsPerSample, pcm: wavBuffer.subarray(44) };
}

function concatenatePcmWavBuffers(wavBuffers: Buffer[], gapMs = 140): Buffer {
  if (wavBuffers.length === 0) return Buffer.alloc(0);
  if (wavBuffers.length === 1) return wavBuffers[0];
  const parsed = wavBuffers.map(extractWavPcmPayload).filter((p) => p.pcm.byteLength > 0);
  if (parsed.length === 0) return wavBuffers[0];

  const { sampleRate, channels, bitsPerSample } = parsed[0];
  const bytesPerSample = Math.max(2, (bitsPerSample / 8) * channels);
  const gapBytes = Math.floor((sampleRate * gapMs) / 1000) * bytesPerSample;
  const silenceBuf = Buffer.alloc(gapBytes);

  const chunks: Buffer[] = [];
  parsed.forEach((p, idx) => {
    chunks.push(p.pcm);
    if (idx < parsed.length - 1 && gapBytes > 0) {
      chunks.push(silenceBuf);
    }
  });
  const combinedPcm = Buffer.concat(chunks);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + combinedPcm.byteLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * bytesPerSample, 28);
  header.writeUInt16LE(bytesPerSample, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(combinedPcm.byteLength, 40);
  return Buffer.concat([header, combinedPcm]);
}

async function synthesizeWithElevenLabs(options: {
  apiKey: string;
  voiceId: string;
  transcript: string;
}): Promise<{
  audioBase64: string;
  totalDurationMs: number;
  firstSpeechMs: number;
  lastSpeechMs: number;
  wordsJson: string;
}> {
  const safeVoiceId = /^[a-zA-Z0-9]{10,36}$/.test(options.voiceId)
    ? options.voiceId
    : 'JBFqnCBsd6RMkjVDRZzb';
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${safeVoiceId}/with-timestamps?output_format=mp3_44100_128`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'xi-api-key': options.apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      text: options.transcript,
      model_id: 'eleven_turbo_v2_5',
      voice_settings: {
        stability: 0.42,
        similarity_boost: 0.78,
        style: 0.35,
        use_speaker_boost: true,
      },
    }),
  });

  if (!resp.ok) {
    throw new Error(`ElevenLabs HTTP ${resp.status}`);
  }

  const payload = (await resp.json()) as {
    audio_base64?: string;
    alignment?: {
      characters?: string[];
      character_start_times_seconds?: number[];
      character_end_times_seconds?: number[];
    };
  };

  if (!payload.audio_base64) {
    throw new Error('ElevenLabs returned empty audio_base64.');
  }

  const chars = payload.alignment?.characters || [];
  const starts = payload.alignment?.character_start_times_seconds || [];
  const ends = payload.alignment?.character_end_times_seconds || [];

  const words: WordTimeEntry[] = [];
  let curWord = '';
  let curStart = 0;
  let curEnd = 0;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const st = Math.round((starts[i] ?? 0) * 1000);
    const en = Math.round((ends[i] ?? (starts[i] ?? 0) + 0.06) * 1000);
    if (/\s/.test(ch)) {
      if (curWord) {
        words.push({ word: curWord, startMs: curStart, endMs: Math.max(curStart + 60, curEnd) });
        curWord = '';
      }
    } else {
      if (!curWord) curStart = st;
      curWord += ch;
      curEnd = en;
    }
  }
  if (curWord) {
    words.push({ word: curWord, startMs: curStart, endMs: Math.max(curStart + 60, curEnd) });
  }

  const firstSpeechMs = words.length ? Math.max(20, words[0].startMs) : 50;
  const lastSpeechMs = words.length ? words[words.length - 1].endMs : 26000;
  const totalDurationMs = Math.max(1000, lastSpeechMs + 280);

  return {
    audioBase64: payload.audio_base64,
    totalDurationMs,
    firstSpeechMs,
    lastSpeechMs,
    wordsJson: JSON.stringify(words),
  };
}

export function createTtsRouter(): Router {
  const router = Router();
  const ttsRateLimit = createIpRateLimiter({
    windowMs: 60_000,
    maxRequests: 25,
    label: 'voiceover synthesis',
  });

  const handleVoiceSync = async (req: Request, res: Response): Promise<void> => {
    try {
      const incomingScenes = Array.isArray(req.body?.scenes)
        ? req.body.scenes.slice(0, 64)
        : typeof req.body?.text === 'string' && req.body.text.trim()
          ? [{ id: 'scene-1', narrationLine: req.body.text.trim(), spokenText: req.body.text.trim() }]
          : [];

      const voiceName = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'].includes(req.body?.voiceName)
        ? String(req.body.voiceName)
        : 'Kore';
      const voiceEngine = req.body?.voiceEngine === 'elevenlabs' ? 'elevenlabs' : 'gemini_tts';
      const elevenLabsVoiceId = String(req.body?.elevenLabsVoiceId || 'JBFqnCBsd6RMkjVDRZzb');
      const styleInstruction =
        sanitizeTrailerCopy(
          String(
            req.body?.styleInstruction ||
              req.body?.style ||
              'Expressive, grounded human commercial narrator, natural conversational pacing, clean breath pauses'
          ),
          28
        ) || 'Expressive grounded human commercial narrator';
      const targetDurationSec = Number(req.body?.targetDurationSec) || 30;
      const minSceneSec = 1.45;

      if (!incomingScenes.length) {
        res.status(400).json({ error: 'No scene narration lines provided.' });
        return;
      }

      const workspace = resolveActiveWorkspaceFromRequest(req.body);
      const cleanDomain = cleanPublicDomain(
        String(req.body?.publicDomain || workspace.domain || 'example.com'),
        workspace.domain || 'example.com'
      );
      const speechOpts = {
        productName: String(req.body?.productName || workspace.productName || ''),
        spokenPronunciation: String(
          req.body?.spokenPronunciation ?? workspace.spokenPronunciation ?? ''
        ),
      };

      const preparedScenes = incomingScenes
        .map((item: Record<string, unknown>, idx: number) => {
          const id = String(item?.id || `scene-${idx + 1}`);
          const visualRaw = sanitizeTrailerCopy(
            String(item?.displayText || item?.narrationLine || ''),
            28
          );
          let displayLine = buildCleanDisplayText(visualRaw, cleanDomain, speechOpts);
          if (displayLine && !/[.!?]$/.test(displayLine)) {
            displayLine = `${displayLine}.`;
          }
          const spokenRaw = String(item?.spokenText || item?.narrationLine || displayLine).trim();
          let spokenLine = buildSpokenTtsScript(spokenRaw, cleanDomain, speechOpts);
          if (spokenLine && !/[.!?]$/.test(spokenLine)) {
            spokenLine = `${spokenLine}.`;
          }
          const plannedDurationSec = Math.max(
            minSceneSec,
            Number(item?.durationSec) || (idx === incomingScenes.length - 1 ? 3.2 : 2.0)
          );
          return { id, narrationLine: displayLine, spokenLine, plannedDurationSec };
        })
        .filter((s: { spokenLine: string }) => Boolean(s.spokenLine));

      const unifiedTranscript = preparedScenes
        .map((s: { spokenLine: string }) => s.spokenLine)
        .join('  ');

      // Voiceover routes directly through Gemini 3.8 Flash-Lite TTS with speech_metadata.style.

      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: 'GEMINI_API_KEY is not configured. Please check Settings > Secrets.',
        });
        return;
      }

      const synthesizeTtsChunk = async (chunkTranscript: string): Promise<Buffer> => {
        let ttsInteraction: Awaited<ReturnType<typeof audioAi.interactions.create>> | null = null;
        let lastTtsErr: unknown;
        for (const delayMs of [0, 1050, 2300, 4200]) {
          if (delayMs > 0) await sleepMs(delayMs);
          try {
            ttsInteraction = await audioAi.interactions.create({
              model: 'gemini-3.8-flash-lite-tts',
              input: [
                {
                  type: 'text',
                  text: chunkTranscript,
                  annotations: [
                    {
                      type: 'speech_metadata',
                      style: styleInstruction,
                    },
                  ],
                },
              ],
              response_format: { type: 'audio' },
              generation_config: {
                speech_config: [{ language: 'en-US', voice: voiceName }],
              },
            });
            break;
          } catch (attemptErr: unknown) {
            lastTtsErr = attemptErr;
            if (!isTransientUpstreamError(attemptErr) && !isQuotaOrRateLimitError(attemptErr)) {
              break;
            }
          }
        }
        if (!ttsInteraction?.output_audio?.data) {
          throw lastTtsErr instanceof Error
            ? lastTtsErr
            : new Error('TTS request returned empty audio.');
        }
        return Buffer.from(ttsInteraction.output_audio.data, 'base64');
      };

      try {
        const CHUNK_SIZE = 12;
        const wavChunks: Buffer[] = [];
        const allSceneTimings: ReturnType<typeof alignSceneWordTimestamps> = [];
        let timelineOffsetSec = 0;

        for (let start = 0; start < preparedScenes.length; start += CHUNK_SIZE) {
          const slice = preparedScenes.slice(start, start + CHUNK_SIZE);
          const isFinalChunk = start + CHUNK_SIZE >= preparedScenes.length;
          const chunkText = slice.map((s: { spokenLine: string }) => s.spokenLine).join('  ');
          const chunkWav = await synthesizeTtsChunk(chunkText);
          wavChunks.push(chunkWav);
          const chunkStats = analyzeWavEnvelope(chunkWav);

          let transcribedOutput = '';
          if (preparedScenes.length <= 24) {
            try {
              const txInteraction = await audioAi.interactions.create({
                model: 'gemini-3.5-transcribe',
                input: [
                  {
                    type: 'audio',
                    data: chunkWav.toString('base64'),
                    mime_type: 'audio/wav',
                  },
                  {
                    type: 'text',
                    text: 'Transcribe this audio accurately and output a JSON array of word objects [{"word": string, "startMs": number, "endMs": number}] with millisecond start and end timestamps for every spoken word.',
                  },
                ],
              });
              transcribedOutput = txInteraction.output_text || '';
            } catch {
              transcribedOutput = '';
            }
          }

          const localTimings = alignSceneWordTimestamps(
            slice,
            transcribedOutput,
            chunkStats,
            slice.reduce((a: number, b: { plannedDurationSec: number }) => a + b.plannedDurationSec, 0),
            minSceneSec
          );

          const offsetMs = Math.round(timelineOffsetSec * 1000);
          localTimings.forEach((entry, localIdx) => {
            const isAbsoluteLast = isFinalChunk && localIdx === localTimings.length - 1;
            const paddedDur = isAbsoluteLast
              ? Number(Math.max(entry.durationSec, 2.8).toFixed(3))
              : entry.durationSec;
            allSceneTimings.push({
              ...entry,
              startTimeSec: Number((entry.startTimeSec + timelineOffsetSec).toFixed(3)),
              durationSec: paddedDur,
              wordTimings: entry.wordTimings.map((w) => ({
                word: w.word,
                startMs: w.startMs + offsetMs,
                endMs: w.endMs + offsetMs,
              })),
            });
          });

          const lastLocal = localTimings[localTimings.length - 1];
          const chunkRealSec = Math.max(
            chunkStats.totalDurationMs / 1000 + (isFinalChunk ? 1.2 : 0.14),
            lastLocal
              ? lastLocal.startTimeSec + lastLocal.durationSec
              : chunkStats.totalDurationMs / 1000
          );
          timelineOffsetSec += chunkRealSec;
        }

        const combinedWav = concatenatePcmWavBuffers(wavChunks, 140);
        const totalStats = analyzeWavEnvelope(combinedWav);
        const unifiedAudioUrl = saveMediaAsset(combinedWav, 'audio/wav', 'wav');
        const wordTimestamps = allSceneTimings.flatMap((s) => s.wordTimings);

        res.json({
          quotaFallback: false,
          engineUsed: 'gemini_tts',
          unifiedAudioUrl,
          unifiedDurationSec: Number((totalStats.totalDurationMs / 1000).toFixed(3)),
          sceneTimings: allSceneTimings,
          wordTimestamps,
        });
      } catch (ttsErr: unknown) {
        if (isQuotaOrRateLimitError(ttsErr) || isTransientUpstreamError(ttsErr)) {
          res.json({
            quotaFallback: true,
            notice: isQuotaOrRateLimitError(ttsErr)
              ? 'Voiceover rate limit reached (429) · Auto-timed scenes safely; Export will retry VO automatically.'
              : 'Voiceover service busy (503) · Auto-timed scenes safely; Export will retry VO automatically.',
            sceneTimings: [],
            wordTimestamps: [],
          });
          return;
        }
        throw ttsErr;
      }
    } catch (err: unknown) {
      const msg = formatGeminiApiError(err, 'Unified voiceover synthesis failed.');
      res.status(500).json({ error: msg });
    }
  };

  // Preserve legacy /api/voice-sync AND mount /api/tts-vo on the exact same verbatim + transcribe pipeline
  router.post('/api/voice-sync', ttsRateLimit, handleVoiceSync);
  router.post('/api/tts-vo', ttsRateLimit, handleVoiceSync);

  return router;
}
