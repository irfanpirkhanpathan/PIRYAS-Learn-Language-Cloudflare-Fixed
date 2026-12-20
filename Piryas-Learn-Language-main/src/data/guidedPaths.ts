
import type {
  CEFRLevel,
  GuidedLevelDifficulty,
  GuidedPathItem,
  GuidedPathQuestion,
} from '../types/piryas';

export const GUIDED_LEVEL_SECTIONS: Array<{
  level: CEFRLevel;
  title: string;
  pathCount: number;
  startPath: number;
  endPath: number;
}> = [
  { level: 'A1', title: 'Beginner Foundations', pathCount: 17, startPath: 1, endPath: 17 },
  { level: 'A2', title: 'Elementary Conversations', pathCount: 17, startPath: 18, endPath: 34 },
  { level: 'B1', title: 'Independent Communication', pathCount: 17, startPath: 35, endPath: 51 },
  { level: 'B2', title: 'Confident Communication', pathCount: 17, startPath: 52, endPath: 68 },
  { level: 'C1', title: 'Advanced Fluency', pathCount: 16, startPath: 69, endPath: 84 },
  { level: 'C2', title: 'Mastery and Nuance', pathCount: 16, startPath: 85, endPath: 100 },
];

const CONTENT: Array<{
  en: string;
  hi: string;
  es: string;
  fr: string;
  de: string;
}> = [
  { en: 'Hello', hi: 'नमस्ते', es: 'Hola', fr: 'Bonjour', de: 'Hallo' },
  { en: 'Thank you', hi: 'धन्यवाद', es: 'Gracias', fr: 'Merci', de: 'Danke' },
  { en: 'Please help me', hi: 'कृपया मेरी मदद करें', es: 'Por favor, ayúdeme', fr: 'Aidez-moi, s’il vous plaît', de: 'Bitte helfen Sie mir' },
  { en: 'Where is the bus stop?', hi: 'बस स्टॉप कहाँ है?', es: '¿Dónde está la parada de autobús?', fr: 'Où est l’arrêt de bus ?', de: 'Wo ist die Bushaltestelle?' },
  { en: 'I would like some coffee', hi: 'मुझे कॉफी चाहिए', es: 'Quisiera un café', fr: 'Je voudrais un café', de: 'Ich hätte gern einen Kaffee' },
  { en: 'I have a reservation', hi: 'मेरी बुकिंग है', es: 'Tengo una reserva', fr: 'J’ai une réservation', de: 'Ich habe eine Reservierung' },
  { en: 'Could you speak more slowly?', hi: 'क्या आप धीरे बोल सकते हैं?', es: '¿Puede hablar más despacio?', fr: 'Pourriez-vous parler plus lentement ?', de: 'Könnten Sie langsamer sprechen?' },
  { en: 'I agree with your idea', hi: 'मैं आपकी बात से सहमत हूँ', es: 'Estoy de acuerdo con tu idea', fr: 'Je suis d’accord avec votre idée', de: 'Ich stimme Ihrer Idee zu' },
  { en: 'We need a better solution', hi: 'हमें बेहतर समाधान चाहिए', es: 'Necesitamos una mejor solución', fr: 'Nous avons besoin d’une meilleure solution', de: 'Wir brauchen eine bessere Lösung' },
  { en: 'Although it was difficult, we succeeded', hi: 'हालाँकि यह कठिन था, फिर भी हम सफल हुए', es: 'Aunque fue difícil, lo conseguimos', fr: 'Même si c’était difficile, nous avons réussi', de: 'Obwohl es schwierig war, hatten wir Erfolg' },
];

const LEVELS: CEFRLevel[] = [
  'A1', 'A2', 'B1', 'B2', 'C1', 'C2',
];

const DIFFICULTIES: GuidedLevelDifficulty[] = [
  'Easy',
  'Medium Easy',
  'Mediumly Hard',
  'Harder than B1',
  'Harder',
  'More Harder & Accurate',
];

const LANG_KEYS: Record<
  string,
  keyof typeof CONTENT[number]
> = {
  en: 'en',
  hi: 'hi',
  es: 'es',
  fr: 'fr',
  de: 'de',
};

function phrase(code: string, index: number): string {
  const key = LANG_KEYS[code.toLowerCase()] || 'en';
  return CONTENT[index % CONTENT.length][key];
}

function createQuestion(
  pathNo: number,
  questionNo: number,
  targetCode: string,
  knownCode: string,
  challenge = false,
): GuidedPathQuestion {
  const index = (pathNo + questionNo - 2) % CONTENT.length;

  const target = phrase(targetCode, index);
  const known = phrase(knownCode, index);

  const kind: GuidedPathQuestion['kind'] = challenge
    ? 'write_answer'
    : questionNo % 3 === 0
      ? 'sentence_builder'
      : questionNo % 2 === 0
        ? 'listening'
        : 'mcq';

  const options = [
    target,
    phrase(targetCode, (index + 1) % CONTENT.length),
    phrase(targetCode, (index + 3) % CONTENT.length),
  ];

  return {
    id: `gp-${pathNo}-q${questionNo}`,
    questionNumber: questionNo,
    isChallengeQuestion: challenge,
    kind,

    stageLabel: challenge
      ? 'Path challenge'
      : `Practice ${questionNo}`,

    prompt: `Translate into ${targetCode.toUpperCase()}: “${known}”`,

    attachedSentence: target,
    attachedSentenceKnown: known,

    wordMeanings: [
      {
        word: target,
        meaning: known,
      },
    ],

    hintClue: `Think about the meaning: ${known}`,

    answerLangCode: targetCode,
    skippable: !challenge,

    audioText: target,
    voiceLangCode: targetCode,

    subHint: 'Read the phrase aloud and notice its word order.',
    phoneticHint: 'Listen to the pronunciation, then repeat slowly.',

    options,
    correctAnswer: target,
    acceptedAnswers: [target],

    explanation: `The target phrase is “${target}”. Its meaning is “${known}”.`,
  };
}

export function generate100GuidedPaths(
  targetLanguage: string,
  knownLanguage: string,
): GuidedPathItem[] {
  return Array.from({ length: 100 }, (_, index) => {
    const pathNumber = index + 1;

    const levelIndex = Math.min(
      5,
      Math.floor(index / 17),
    );

    const level = LEVELS[levelIndex];

    const phraseIndex = index % CONTENT.length;

    const target = phrase(targetLanguage, phraseIndex);
    const known = phrase(knownLanguage, phraseIndex);

    const colorThemes = [
      {
        name: 'Emerald',
        circleClass: 'bg-emerald-100 text-emerald-800',
        ringClass: 'ring-emerald-400',
        badgeTextClass: 'text-emerald-700',
      },
      {
        name: 'Sky',
        circleClass: 'bg-sky-100 text-sky-800',
        ringClass: 'ring-sky-400',
        badgeTextClass: 'text-sky-700',
      },
      {
        name: 'Indigo',
        circleClass: 'bg-indigo-100 text-indigo-800',
        ringClass: 'ring-indigo-400',
        badgeTextClass: 'text-indigo-700',
      },
      {
        name: 'Amber',
        circleClass: 'bg-amber-100 text-amber-800',
        ringClass: 'ring-amber-400',
        badgeTextClass: 'text-amber-700',
      },
      {
        name: 'Rose',
        circleClass: 'bg-rose-100 text-rose-800',
        ringClass: 'ring-rose-400',
        badgeTextClass: 'text-rose-700',
      },
      {
        name: 'Violet',
        circleClass: 'bg-violet-100 text-violet-800',
        ringClass: 'ring-violet-400',
        badgeTextClass: 'text-violet-700',
      },
    ];

    return {
      id: `${targetLanguage}-gp-${pathNumber}`,
      pathNumber,
      level,
      difficultyLabel: DIFFICULTIES[levelIndex],

      title: `Path ${pathNumber}: ${
        [
          'Greetings',
          'Everyday needs',
          'Travel conversations',
          'Work and study',
          'Ideas and opinions',
          'Fluent expression',
        ][levelIndex]
      }`,

      subtitle: `Build practical ${level} communication skills with guided practice.`,

      newWordTarget: target,
      newWordKnown: known,

      newWordsList: [0, 1, 2].map((offset) => ({
        target: phrase(
          targetLanguage,
          (phraseIndex + offset) % CONTENT.length,
        ),
        known: phrase(
          knownLanguage,
          (phraseIndex + offset) % CONTENT.length,
        ),
        phonetic: 'Listen and repeat',
      })),

      worldLabel: [
        'First Steps',
        'Daily Life',
        'Around Town',
        'Professional World',
        'Ideas & Culture',
        'Mastery',
      ][levelIndex],

      colorTheme: colorThemes[levelIndex],

      commonQuestions: [1, 2, 3].map((number) =>
        createQuestion(
          pathNumber,
          number,
          targetLanguage,
          knownLanguage,
        ),
      ),

      challengeQuestion: createQuestion(
        pathNumber,
        4,
        targetLanguage,
        knownLanguage,
        true,
      ),

      mysteryBoxId: `${targetLanguage}-mystery-${pathNumber}`,

      mysteryReward: {
        gems: 2 + (pathNumber % 5),
        xp: 15 + levelIndex * 5,
        streakFreeze: pathNumber % 10 === 0,
        label:
          pathNumber % 10 === 0
            ? 'Streak freeze bonus'
            : 'Learning reward',
      },
    };
  });
}
