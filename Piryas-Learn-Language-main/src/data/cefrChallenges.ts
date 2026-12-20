
import type {
  CEFRChallenge,
  CEFRDifficulty,
  CEFRLevel,
} from '../types/piryas';

interface PhaseGroup {
  phase: number;
  level: CEFRLevel;
  difficulty: CEFRDifficulty;
  title: string;
  questions: CEFRChallenge[];
}

const PHRASES: Array<{
  en: string;
  hi: string;
  es: string;
  fr: string;
  de: string;
  it: string;
}> = [
  { en: 'Hello', hi: 'नमस्ते', es: 'Hola', fr: 'Bonjour', de: 'Hallo', it: 'Ciao' },
  { en: 'Good morning', hi: 'सुप्रभात', es: 'Buenos días', fr: 'Bonjour', de: 'Guten Morgen', it: 'Buongiorno' },
  { en: 'Thank you', hi: 'धन्यवाद', es: 'Gracias', fr: 'Merci', de: 'Danke', it: 'Grazie' },
  { en: 'Please', hi: 'कृपया', es: 'Por favor', fr: 'S’il vous plaît', de: 'Bitte', it: 'Per favore' },
  { en: 'Where is the station?', hi: 'स्टेशन कहाँ है?', es: '¿Dónde está la estación?', fr: 'Où est la gare ?', de: 'Wo ist der Bahnhof?', it: 'Dov’è la stazione?' },
  { en: 'I need some water', hi: 'मुझे पानी चाहिए', es: 'Necesito agua', fr: 'J’ai besoin d’eau', de: 'Ich brauche Wasser', it: 'Ho bisogno d’acqua' },
  { en: 'How much does it cost?', hi: 'इसकी कीमत कितनी है?', es: '¿Cuánto cuesta?', fr: 'Combien ça coûte ?', de: 'Wie viel kostet das?', it: 'Quanto costa?' },
  { en: 'I do not understand', hi: 'मुझे समझ नहीं आया', es: 'No entiendo', fr: 'Je ne comprends pas', de: 'Ich verstehe nicht', it: 'Non capisco' },
  { en: 'Could you repeat that?', hi: 'क्या आप दोहरा सकते हैं?', es: '¿Puede repetirlo?', fr: 'Pouvez-vous répéter ?', de: 'Können Sie das wiederholen?', it: 'Può ripeterlo?' },
  { en: 'I am learning every day', hi: 'मैं हर दिन सीख रहा हूँ', es: 'Aprendo todos los días', fr: 'J’apprends chaque jour', de: 'Ich lerne jeden Tag', it: 'Imparo ogni giorno' },
  { en: 'The meeting starts at nine', hi: 'बैठक नौ बजे शुरू होती है', es: 'La reunión empieza a las nueve', fr: 'La réunion commence à neuf heures', de: 'Das Treffen beginnt um neun', it: 'La riunione inizia alle nove' },
  { en: 'We should practice together', hi: 'हमें साथ अभ्यास करना चाहिए', es: 'Deberíamos practicar juntos', fr: 'Nous devrions pratiquer ensemble', de: 'Wir sollten zusammen üben', it: 'Dovremmo esercitarci insieme' },
];

const LANG: Record<
  string,
  keyof typeof PHRASES[number]
> = {
  en: 'en',
  hi: 'hi',
  es: 'es',
  fr: 'fr',
  de: 'de',
  it: 'it',
};

const LEVELS: CEFRLevel[] = [
  'A1', 'A1', 'A2', 'A2', 'B1', 'B1',
  'B2', 'B2', 'C1', 'C1', 'C2', 'C2',
];

const LEVEL_FOR_PHASE = (phase: number): CEFRLevel =>
  ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'][
    Math.min(5, Math.floor((phase - 1) / 9))
  ] as CEFRLevel;

const DIFFICULTY_FOR_PHASE = (
  phase: number,
): CEFRDifficulty =>
  phase <= 15
    ? 'Foundation'
    : phase <= 35
      ? 'Intermediate'
      : 'Hard';

function textFor(code: string, index: number): string {
  const key = LANG[code.toLowerCase()] || 'en';
  return PHRASES[index % PHRASES.length][key];
}

export function getMultilingualGlossForEnglish(
  englishText: string,
  languageCode: string,
): string {
  const normalized = englishText.trim().toLowerCase();

  const index = PHRASES.findIndex(
    (phrase) => phrase.en.toLowerCase() === normalized,
  );

  if (index >= 0) {
    return textFor(languageCode, index);
  }

  return languageCode === 'hi'
    ? `अर्थ: ${englishText}`
    : englishText;
}

export function generate50PhasesChallenges(
  targetLanguage: string,
  knownLanguage: string,
  directionMode:
    | 'mixed'
    | 'known_to_target'
    | 'target_to_known' = 'mixed',
): CEFRChallenge[] {
  const challenges: CEFRChallenge[] = [];

  for (let phase = 1; phase <= 50; phase += 1) {
    for (let question = 1; question <= 10; question += 1) {
      const index =
        ((phase - 1) * 10 + question - 1) % PHRASES.length;

      const target = textFor(targetLanguage, index);
      const known = textFor(knownLanguage, index);

      const reverse =
        directionMode === 'target_to_known' ||
        (directionMode === 'mixed' &&
          (phase + question) % 2 === 0);

      const prompt = reverse ? target : known;
      const answer = reverse ? known : target;

      const optionIndexes = [
        index,
        (index + 1) % PHRASES.length,
        (index + 3) % PHRASES.length,
        (index + 5) % PHRASES.length,
      ];

      const options = [
        ...new Set(
          optionIndexes.map((n) =>
            reverse
              ? textFor(knownLanguage, n)
              : textFor(targetLanguage, n),
          ),
        ),
      ];

      const level = LEVEL_FOR_PHASE(phase);

      const category = [
        'Vocabulary',
        'Everyday conversation',
        'Travel',
        'Listening',
        'Grammar',
      ][(phase + question) % 5];

      challenges.push({
        id: `${targetLanguage}-p${phase}-q${question}`,
        index: (phase - 1) * 10 + question,
        phase,
        questionInPhase: question,
        phaseTitle: `Phase ${phase}: ${category}`,
        level,
        difficulty: DIFFICULTY_FOR_PHASE(phase),
        category,
        direction: reverse
          ? 'target_to_known'
          : 'known_to_target',

        promptQuestion: `Choose the correct translation: “${prompt}”`,
        voiceText: prompt,
        voiceLangCode: reverse
          ? targetLanguage
          : knownLanguage,

        options,
        correctAnswer: answer,
        englishReference: PHRASES[index].en,

        explanation: `The matching phrase is “${answer}”. English reference: “${PHRASES[index].en}”.`,

        xpReward: 5 + Math.floor((phase - 1) / 10) * 2,

        imagePath: '',
        imageCaption: `${category} practice`,

        realLifeEvidence: {
          sourceType: 'Practical conversation',
          contextLabel: category,
          targetExcerpt: target,
          knownExcerpt: known,
          usageTip:
            'Say the phrase aloud, then use it in a short real-life sentence.',
        },
      });
    }
  }

  return challenges;
}

export function groupChallengesByPhase(
  challenges: CEFRChallenge[],
): PhaseGroup[] {
  const groups = new Map<number, PhaseGroup>();

  for (const challenge of challenges) {
    let group = groups.get(challenge.phase);

    if (!group) {
      group = {
        phase: challenge.phase,
        level: challenge.level,
        difficulty: challenge.difficulty,
        title: challenge.phaseTitle,
        questions: [],
      };

      groups.set(challenge.phase, group);
    }

    group.questions.push(challenge);
  }

  return [...groups.values()].sort(
    (a, b) => a.phase - b.phase,
  );
}
