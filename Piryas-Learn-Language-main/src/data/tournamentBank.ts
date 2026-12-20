
import type {
  TournamentQuestion,
  TournamentQuestionKind,
  TournamentDifficultyTier,
  CEFRLevel,
} from '../types/piryas';

interface ExamOptions {
  roundId: string;
  uid: string;
  knownLanguage: string;
  targetLanguage: string;
  attemptNonce: string;
}

const PHRASES: Array<{
  en: string;
  hi: string;
  es: string;
  fr: string;
  de: string;
  it: string;
}> = [
  { en: 'Good morning', hi: 'सुप्रभात', es: 'Buenos días', fr: 'Bonjour', de: 'Guten Morgen', it: 'Buongiorno' },
  { en: 'Thank you very much', hi: 'बहुत धन्यवाद', es: 'Muchas gracias', fr: 'Merci beaucoup', de: 'Vielen Dank', it: 'Grazie mille' },
  { en: 'Where is the train station?', hi: 'रेलवे स्टेशन कहाँ है?', es: '¿Dónde está la estación de tren?', fr: 'Où est la gare ?', de: 'Wo ist der Bahnhof?', it: 'Dov’è la stazione?' },
  { en: 'I would like a glass of water', hi: 'मुझे एक गिलास पानी चाहिए', es: 'Quisiera un vaso de agua', fr: 'Je voudrais un verre d’eau', de: 'Ich möchte ein Glas Wasser', it: 'Vorrei un bicchiere d’acqua' },
  { en: 'Could you help me?', hi: 'क्या आप मेरी मदद कर सकते हैं?', es: '¿Puede ayudarme?', fr: 'Pourriez-vous m’aider ?', de: 'Könnten Sie mir helfen?', it: 'Potrebbe aiutarmi?' },
  { en: 'I am learning a new language', hi: 'मैं एक नई भाषा सीख रहा हूँ', es: 'Estoy aprendiendo un idioma nuevo', fr: 'J’apprends une nouvelle langue', de: 'Ich lerne eine neue Sprache', it: 'Sto imparando una nuova lingua' },
  { en: 'The book is on the table', hi: 'किताब मेज़ पर है', es: 'El libro está sobre la mesa', fr: 'Le livre est sur la table', de: 'Das Buch liegt auf dem Tisch', it: 'Il libro è sul tavolo' },
  { en: 'Please speak slowly', hi: 'कृपया धीरे बोलिए', es: 'Por favor, hable despacio', fr: 'Parlez lentement, s’il vous plaît', de: 'Bitte sprechen Sie langsam', it: 'Per favore, parli lentamente' },
  { en: 'I need to buy a ticket', hi: 'मुझे टिकट खरीदना है', es: 'Necesito comprar un billete', fr: 'Je dois acheter un billet', de: 'Ich muss eine Fahrkarte kaufen', it: 'Devo comprare un biglietto' },
  { en: 'We will meet tomorrow', hi: 'हम कल मिलेंगे', es: 'Nos vemos mañana', fr: 'Nous nous verrons demain', de: 'Wir treffen uns morgen', it: 'Ci vediamo domani' },
  { en: 'The weather is beautiful today', hi: 'आज मौसम बहुत अच्छा है', es: 'Hoy hace muy buen tiempo', fr: 'Il fait beau aujourd’hui', de: 'Heute ist das Wetter schön', it: 'Oggi il tempo è bellissimo' },
  { en: 'I understand the question', hi: 'मैं प्रश्न समझता हूँ', es: 'Entiendo la pregunta', fr: 'Je comprends la question', de: 'Ich verstehe die Frage', it: 'Capisco la domanda' },
];

const LANGUAGE_KEYS: Record<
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
  'A1', 'A2', 'B1', 'B2', 'C1', 'C2',
];

const KINDS: TournamentQuestionKind[] = [
  'mcq',
  'write_answer',
  'sentence_builder',
  'translation_challenge',
  'grammar_challenge',
  'vocab_challenge',
  'sentence_scramble',
  'sentence_correction',
  'create_word',
  'advanced_challenge',
];

const TIERS: TournamentDifficultyTier[] = [
  'Easy',
  'Medium',
  'Hard',
  'Advanced',
];

function phraseFor(code: string, index: number): string {
  const key = LANGUAGE_KEYS[code.toLowerCase()] || 'en';
  return PHRASES[index % PHRASES.length][key];
}

export function generatePersonalizedTournamentExam(
  options: ExamOptions,
): TournamentQuestion[] {
  const {
    knownLanguage,
    targetLanguage,
    roundId,
    uid,
    attemptNonce,
  } = options;

  const questions: TournamentQuestion[] = [];

  for (let index = 0; index < 40; index += 1) {
    const phraseIndex =
      (index * 7 + roundId.length + uid.length + attemptNonce.length) %
      PHRASES.length;

    const source = phraseFor(knownLanguage, phraseIndex);
    const answer = phraseFor(targetLanguage, phraseIndex);

    const distractors = [1, 2, 3].map((offset) =>
      phraseFor(
        targetLanguage,
        (phraseIndex + offset) % PHRASES.length,
      ),
    );

    const category = KINDS[index % KINDS.length];

    const difficultyTier =
      TIERS[Math.min(3, Math.floor(index / 10))];

    const promptKnown =
      category === 'mcq' ||
      category === 'translation_challenge'
        ? `Choose the correct ${targetLanguage.toUpperCase()} translation of: “${source}”`
        : category === 'sentence_builder'
          ? `Build the ${targetLanguage.toUpperCase()} sentence for: “${source}”`
          : category === 'sentence_correction'
            ? `Translate and check this meaning: “${source}”`
            : `Write or say the ${targetLanguage.toUpperCase()} equivalent of: “${source}”`;

    questions.push({
      id: `tq-${roundId}-${index + 1}`,
      questionNumber: index + 1,
      category,
      difficultyTier,
      cefrLevel: LEVELS[Math.min(5, Math.floor(index / 7))],
      promptKnown,
      helperKnown: `Meaning: ${source}`,
      targetLangCode: targetLanguage,
      knownLangCode: knownLanguage,
      audioText: answer,

      options:
        category === 'mcq' ||
        category === 'translation_challenge'
          ? [answer, ...distractors].sort((a, b) =>
              a.localeCompare(b),
            )
          : undefined,

      tiles:
        category === 'sentence_builder' ||
        category === 'sentence_scramble'
          ? answer.split(/\s+/).sort((a, b) =>
              a.localeCompare(b),
            )
          : undefined,

      correctAnswer: answer,

      explanation: `A useful ${targetLanguage.toUpperCase()} phrase. Compare the word order and pronunciation with the model answer.`,
    });
  }

  return questions;
}
