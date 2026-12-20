export interface VocabTranslation {
  text: string;
  phonetic: string;
}

export interface VocabConcept {
  id: string;
  translations: Record<string, VocabTranslation>;
  sentenceTranslations: Record<string, string>;
}

const makeConcept = (
  id: string,
  en: string,
  hi: string,
  enSentence: string,
  hiSentence: string
): VocabConcept => ({
  id,
  translations: {
    en: { text: en, phonetic: en },
    hi: { text: hi, phonetic: hi },
  },
  sentenceTranslations: {
    en: enSentence,
    hi: hiSentence,
  },
});

export const VOCAB_CONCEPTS: VocabConcept[] = [
  makeConcept("hello", "Hello", "नमस्ते", "Hello, how are you?", "नमस्ते, आप कैसे हैं?"),
  makeConcept("water", "Water", "पानी", "Please give me water.", "कृपया मुझे पानी दीजिए।"),
  makeConcept("thank_you", "Thank you", "धन्यवाद", "Thank you for your help.", "आपकी मदद के लिए धन्यवाद।"),
  makeConcept("food", "Food", "खाना", "The food is delicious.", "खाना स्वादिष्ट है।"),
  makeConcept("help", "Help", "मदद", "Can you help me?", "क्या आप मेरी मदद कर सकते हैं?"),
  makeConcept("work", "Work", "काम", "I am going to work.", "मैं काम पर जा रहा हूँ।"),
  makeConcept("time", "Time", "समय", "What time is it?", "अभी कितना समय हुआ है?"),
  makeConcept("book", "Book", "किताब", "I am reading a book.", "मैं एक किताब पढ़ रहा हूँ।"),
  makeConcept("learn", "Learn", "सीखना", "I want to learn.", "मैं सीखना चाहता हूँ।"),
  makeConcept("friend", "Friend", "दोस्त", "My friend is here.", "मेरा दोस्त यहाँ है।"),
];
