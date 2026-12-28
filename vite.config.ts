import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

const ROOT_DIR = import.meta.dirname;

/**
 * Splits @mediabunny/aac-encoder's 1.1 MB inline worker template string into
 * 3 equal virtual ES modules (< 500 KB each after minification) so every single
 * asset in dist/assets/ stays strictly under 800 KB (well under Yandex API
 * Gateway's 2.5 MB response cap) while producing the exact same runtime string.
 */
function splitAacEncoderWorkerPlugin(): Plugin {
  const START_MARKER = 'var encode_worker_default = () => inline_worker_default(`';
  const END_MARKER = '`, cache, "@mediabunny/aac-encoder:workerUrl");';
  const VIRTUAL_PREFIX = '\0pulsecut-aac-part-';
  const partMap = new Map<string, string>();

  function splitRawTemplateSafely(raw: string, parts: number): string[] {
    const out: string[] = [];
    const targetLen = Math.ceil(raw.length / parts);
    let cursor = 0;
    for (let p = 0; p < parts - 1; p++) {
      const idealEnd = Math.min(raw.length, cursor + targetLen);
      let i = cursor;
      while (i < idealEnd && i < raw.length) {
        if (raw[i] === '\\') {
          i += 2;
        } else {
          i += 1;
        }
      }
      // Avoid splitting right between `$` and `{`
      if (i > cursor && raw[i - 1] === '$' && raw[i] === '{') {
        i += 1;
      }
      out.push(raw.slice(cursor, i));
      cursor = i;
    }
    out.push(raw.slice(cursor));
    return out;
  }

  return {
    name: 'split-mediabunny-aac-worker',
    enforce: 'pre',
    resolveId(id) {
      if (id.startsWith('virtual:pulsecut-aac-part-')) {
        return VIRTUAL_PREFIX + id.slice('virtual:pulsecut-aac-part-'.length);
      }
      return null;
    },
    load(id) {
      if (id.startsWith(VIRTUAL_PREFIX)) {
        const idx = id.slice(VIRTUAL_PREFIX.length);
        return partMap.get(idx) ?? 'export default "";';
      }
      return null;
    },
    transform(code, id) {
      if (!id.includes('mediabunny-aac-encoder')) {
        return null;
      }
      const startIdx = code.indexOf(START_MARKER);
      if (startIdx === -1) return null;
      const bodyStart = startIdx + START_MARKER.length;
      const endIdx = code.indexOf(END_MARKER, bodyStart);
      if (endIdx === -1) return null;

      const rawBody = code.slice(bodyStart, endIdx);
      const chunks = splitRawTemplateSafely(rawBody, 3);
      chunks.forEach((chunk, index) => {
        partMap.set(String(index), `export default \`${chunk}\`;`);
      });

      const imports = chunks
        .map((_, index) => `import __aacWorkerPart${index} from 'virtual:pulsecut-aac-part-${index}';`)
        .join('\n');
      const joinedExpr = chunks.map((_, index) => `__aacWorkerPart${index}`).join(' + ');
      const replacement = `var encode_worker_default = () => inline_worker_default(${joinedExpr}, cache, "@mediabunny/aac-encoder:workerUrl");`;

      return {
        code: `${imports}\n${code.slice(0, startIdx)}${replacement}${code.slice(endIdx + END_MARKER.length)}`,
        map: null,
      };
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      splitAacEncoderWorkerPlugin(),
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(ROOT_DIR, '.'),
      },
    },
    build: {
      chunkSizeWarningLimit: 800,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor-react',
                test: /node_modules\/(react|react-dom|scheduler)\//,
                priority: 40,
              },
              {
                name: 'vendor-three-core',
                test: /node_modules\/three\/build\/three\.core/,
                priority: 35,
              },
              {
                name: 'vendor-three-webgpu',
                test: /node_modules\/three\/build\/three\.webgpu/,
                priority: 35,
              },
              {
                name: 'vendor-three-tsl',
                test: /node_modules\/three\/build\/three\.tsl/,
                priority: 35,
              },
              {
                name: 'vendor-three-addons',
                test: /node_modules\/three\/examples\//,
                priority: 35,
              },
              {
                name: 'vendor-mediabunny',
                test: /node_modules\/mediabunny\//,
                priority: 40,
              },
              {
                name: 'vendor-aac-part-0',
                test: /pulsecut-aac-part-0/,
                priority: 38,
              },
              {
                name: 'vendor-aac-part-1',
                test: /pulsecut-aac-part-1/,
                priority: 38,
              },
              {
                name: 'vendor-aac-part-2',
                test: /pulsecut-aac-part-2/,
                priority: 38,
              },
              {
                name: 'vendor-shaders',
                test: /node_modules\/@paper-design\//,
                priority: 25,
              },
              {
                name: 'vendor-icons',
                test: /node_modules\/lucide-react\//,
                priority: 25,
              },
              {
                name: 'vendor-motion',
                test: /node_modules\/(motion|framer-motion)\//,
                priority: 25,
              },
              {
                name: 'vendor-ui',
                test: /node_modules\/(@assistant-ui|@radix-ui|@floating-ui)\//,
                priority: 20,
              },
            ],
          },
        },
      },
    },
    server: {
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
