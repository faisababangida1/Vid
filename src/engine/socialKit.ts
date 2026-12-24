import type { SocialPostKit, TrailerProject } from '../types/trailer';
import { cleanPublicDomain, sanitizeBrandClosingCopy } from './brandUtils';
import { sanitizeKineticCopy } from './timeline';
import { scrubCorporateSlop } from './visualDirection';

function stripDashesAndSlop(input: string): string {
  return scrubCorporateSlop(
    (input || '')
      .replace(/[\u2014\u2013_]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

function buildCoverHeadlineFromHook(rawHook: string, productName: string): string {
  const cleaned = sanitizeKineticCopy(
    rawHook.replace(/[?!.]+$/g, '').trim(),
    6
  );
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 3 && words.length <= 6) {
    return words.join(' ');
  }
  if (words.length > 6) {
    return words.slice(0, 6).join(' ');
  }
  const fallback = sanitizeKineticCopy(`${productName} Calm School Mornings`, 5);
  const fbWords = fallback.split(/\s+/).filter(Boolean);
  return fbWords.length >= 3 ? fbWords.join(' ') : 'Calm Modern School Mornings';
}

/**
 * Deterministically builds a Ready-to-Post Social Kit (TikTok Caption, Instagram Reels Caption,
 * Pinned First Comment, and 3-6 word Video Cover Headline) tailored to the active trailer's
 * exact hook, emotional curve, audience angle, and clean root domain (`nguru.org`).
 */
export function buildReadyToPostSocialKit(project: TrailerProject): SocialPostKit {
  const brand = project.brand;
  const productName = stripDashesAndSlop(brand.productName || 'Nguru OS');
  const rootDomain = cleanPublicDomain(brand.publicDomain || brand.url, 'nguru.org');
  const scenes = project.scenes || [];

  const mirrorScene = scenes[0];
  const weightScene = scenes[1] || scenes[0];
  const reliefScene =
    scenes.find(
      (s, i) =>
        i >= 2 &&
        i < scenes.length - 1 &&
        s.sceneType !== 'cold_open_tension' &&
        s.sceneType !== 'before_after_split'
    ) || scenes[Math.min(2, Math.max(0, scenes.length - 1))];

  const rawHook = sanitizeBrandClosingCopy(
    stripDashesAndSlop(mirrorScene?.kineticText?.headline || mirrorScene?.narrationLine || ''),
    rootDomain
  );
  const mirrorNarration = sanitizeBrandClosingCopy(
    stripDashesAndSlop(mirrorScene?.narrationLine || rawHook),
    rootDomain
  );
  const weightNarration = sanitizeBrandClosingCopy(
    stripDashesAndSlop(weightScene?.narrationLine || ''),
    rootDomain
  );
  const reliefNarration = sanitizeBrandClosingCopy(
    stripDashesAndSlop(reliefScene?.narrationLine || ''),
    rootDomain
  );

  const combinedContext = `${productName} ${brand.tagline} ${brand.deepContext} ${mirrorNarration}`.toLowerCase();
  const isSchoolDomain = /school|student|pupil|exam|tuition|bursar|teacher|proprietor|nguru|fee/.test(
    combinedContext
  );

  const videoCoverHeadline = sanitizeBrandClosingCopy(
    buildCoverHeadlineFromHook(rawHook, productName),
    rootDomain
  );

  if (isSchoolDomain) {
    const isTeacherExamAngle = /handwrit|ocr|exam\s+paper|question|typing\s+exam/.test(
      `${mirrorNarration} ${reliefNarration}`.toLowerCase()
    );
    const isParentCareAngle = /absent|absence|attendance|mother|father|parent\s+alert/.test(
      `${mirrorNarration} ${weightNarration}`.toLowerCase()
    );
    const isContrarianWebsiteAngle = /website|abandoned|portal/.test(
      `${mirrorNarration} ${weightNarration}`.toLowerCase()
    );

    const tiktokSearchLine = isTeacherExamAngle
      ? 'Exam preparation for teachers and private school management in Nigeria.'
      : isParentCareAngle
        ? 'Parent attendance alerts and private school management in Nigeria.'
        : 'School fees collection in Nigeria and calm private school management.';

    const hashtags = isTeacherExamAngle
      ? '#NigerianTeachers #PrivateSchoolsNigeria #SchoolManagement #ExamPrep #EdTechAfrica'
      : '#SchoolFeesNigeria #PrivateSchoolOwners #NigerianSchools #SchoolManagement #EdTechNigeria';

    const tiktokCaption = sanitizeBrandClosingCopy(
      `${mirrorNarration} ${reliefNarration}\n\n${tiktokSearchLine} Learn more at ${rootDomain}\n\n${hashtags}`,
      rootDomain
    );

    const instagramReelsCaption = sanitizeBrandClosingCopy(
      `${mirrorNarration}\n\n${weightNarration ? `${weightNarration} ` : ''}${reliefNarration}\n\nWith ${productName}, proprietors, bursars, teachers, and parents stay in sync without paper chaos or late nights.\n\nVisit ${rootDomain} to explore how it works, talk with our team, or register your school.`,
      rootDomain
    );

    const pinnedFirstComment = isTeacherExamAngle
      ? 'Teachers and school owners, how many evenings does typing and formatting term exam questions usually take in your school?'
      : isParentCareAngle
        ? 'School proprietors and parents, how quickly do families in your school hear when a pupil misses morning assembly or has a fee update?'
        : isContrarianWebsiteAngle
          ? 'Honest question for school proprietors: what has caused more stress this term, your public website or tracking unpaid school fees and exam clearance?'
          : 'Teachers and proprietors, what is the biggest morning headache during exam week in your school right now: lost paper fee slips or late exam typing?';

    return {
      tiktokCaption,
      instagramReelsCaption,
      pinnedFirstComment,
      videoCoverHeadline,
    };
  }

  // General SaaS fallback tailored to non-school brands
  const tiktokCaption = sanitizeBrandClosingCopy(
    `${mirrorNarration} ${reliefNarration}\n\nModern workflow automation with ${productName}. See it live at ${rootDomain}\n\n#SaaS #ProductLaunch #WorkflowAutomation #FounderLife`,
    rootDomain
  );

  const instagramReelsCaption = sanitizeBrandClosingCopy(
    `${mirrorNarration}\n\n${weightNarration ? `${weightNarration} ` : ''}${reliefNarration}\n\nExplore ${productName} or reach our team directly at ${rootDomain}`,
    rootDomain
  );

  const pinnedFirstComment = `Honest question for founders and operators: how many hours a week is this manual step still costing your team right now?`;

  return {
    tiktokCaption,
    instagramReelsCaption,
    pinnedFirstComment,
    videoCoverHeadline,
  };
}
