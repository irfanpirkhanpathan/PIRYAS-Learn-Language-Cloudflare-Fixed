import { getLanguageByCode } from '../data/languages';
import type {
  CEFRLevel,
  FlashcardItem,
  GrammarExercise,
  LanguageProgressData,
  UserProfile,
} from '../types/piryas';

export type CoachMode =
  | 'conversation'
  | 'differences'
  | 'english_meaning'
  | 'grammar_check'
  | 'pronunciation'
  | 'exercise_gen';

export interface SmartCoachResponse {
  reply: string;
  englishMeaning: string;
  targetSnippet: string;
  grammarFeedback?: string;
  pronunciationScore?: number;
  wordBreakdown?: Array<{ word: string; matched: boolean }>;
  followUpExercise?: {
    prompt: string;
    options: string[];
    correctAnswer: string;
    explanation: string;
  };
  cefrLevel: CEFRLevel;
  engineSource: 'local_offline' | 'cloud_gemini';
}

export interface DailyRecommendation {
  id: string;
  title: string;
  reason: string;
  cefrLevel: CEFRLevel;
  actionType: 'flashcards' | 'grammar' | 'speaking' | 'path';
  xpPotential: number;
}

const PHONOLOGY_TIPS: Record<string, string> = {
  de: 'Keep German long/short vowels distinct, round lips cleanly on ü/ö, and pronounce final -d/-g firmly.',
  fr: 'Relax the tongue for nasal vowels (an, on, in), avoid aspirating p/t/k, and link final consonants gently on liaison.',
  es: 'Keep all 5 Spanish vowels crisp and pure without gliding, and tap the single r cleanly against the alveolar ridge.',
  ja: 'Give every Japanese mora equal timing; avoid English stress accents and keep vowels short unless marked long.',
  zh: 'Anchor the pitch contour of each Mandarin tone before speaking faster; distinguish aspirated p/t/k from b/d/g.',
  ar: 'Produce pharyngeal/emphatic consonants (ص ض ط ظ ع ح) from the back of the throat while keeping short vowels crisp.',
  hi: 'Contrast aspirated consonants (ख, फ, थ, ध) with a clear breath burst against unaspirated ones.',
  ko: 'Keep Korean plain, aspirated (ㅋ, ㅌ, ㅍ), and tense (ㄲ, ㄸ, ㅃ) consonants cleanly separated.',
  it: 'Hold double consonants (geminates like tt, ll, rr) slightly longer; keep final vowels open and unreduced.',
  pt: 'Keep unstressed vowels reduced cleanly in European/Brazilian rhythm and voice nasal endings (-ão, -õe).',
  ru: 'Observe vowel reduction on unstressed o -> a and keep palatalized (soft) consonants clearly lifted.',
  tr: 'Follow Turkish vowel harmony smoothly and keep each agglutinated suffix evenly articulated.',
  nl: 'Round diphthongs (ui, ij, eu) carefully and pronounce the velar g/ch cleanly.',
  sv: 'Distinguish Swedish pitch-accent melody and keep long vowels paired with short consonants (or vice versa).',
  en: 'Focus on stressed vs unstressed schwa rhythm, clear th (/θ/, /ð/) airflow, and final consonant releases.',
};

const CEFR_SCENARIO_PHRASES: Record<CEFRLevel, Record<string, { target: string; en: string; note: string }>> = {
  A1: {
    de: { target: 'Guten Tag! Ich lerne Deutsch und möchte einen Kaffee bestellen.', en: 'Good day! I am learning German and would like to order a coffee.', note: 'Polite everyday A1 opener using "möchte" (would like).' },
    es: { target: '¡Hola! Estoy aprendiendo español. ¿Cuánto cuesta esto, por favor?', en: 'Hello! I am learning Spanish. How much does this cost, please?', note: 'Core A1 present progressive + polite price inquiry.' },
    fr: { target: 'Bonjour ! Je voudrais un café et une table pour deux, s’il vous plaît.', en: 'Hello! I would like a coffee and a table for two, please.', note: 'A1 conditional polite request with "je voudrais".' },
    ja: { target: 'こんにちは。日本語を勉強しています。これはいくらですか。', en: 'Hello. I am studying Japanese. How much is this?', note: 'Polite です/ます A1 survival pattern.' },
    hi: { target: 'नमस्ते! मैं हिंदी सीख रहा हूँ। कृपया धीरे बोलिए।', en: 'Hello! I am learning Hindi. Please speak slowly.', note: 'Polite A1 imperative with कृपया.' },
    en: { target: 'Hello! I am practicing my English today. Could you please speak slowly?', en: 'Polite A1 request for slower speech.', note: 'Uses polite modal "Could you".' },
  },
  A2: {
    de: { target: 'Gestern bin ich mit dem Zug gefahren, weil das Wetter schön war.', en: 'Yesterday I traveled by train because the weather was nice.', note: 'A2 Perfekt past tense + subordinate clause with "weil" (verb-final).' },
    es: { target: 'El fin de semana pasado visité el mercado y compré fruta fresca.', en: 'Last weekend I visited the market and bought fresh fruit.', note: 'A2 preterite tense narration of past events.' },
    fr: { target: 'Hier soir, j’ai préparé le dîner avant de regarder un film.', en: 'Last evening, I cooked dinner before watching a movie.', note: 'A2 passé composé + infinitive connector.' },
    ja: { target: '週末に友達と映画を見て、それから晩ご飯を食べました。', en: 'On the weekend I watched a movie with a friend and then ate dinner.', note: 'A2 て-form clause chaining.' },
    hi: { target: 'कल मैं बाज़ार गया था और मैंने ताज़े फल खरीदे।', en: 'Yesterday I went to the market and bought fresh fruit.', note: 'A2 simple past with ergative ने marker.' },
    en: { target: 'Yesterday I took the train downtown and met an old colleague for lunch.', en: 'A2 past simple narrative with time sequencing.', note: 'Natural irregular past forms.' },
  },
  B1: {
    de: { target: 'Obwohl der Termin kurzfristig verschoben wurde, konnten wir alles rechtzeitig klären.', en: 'Although the appointment was moved at short notice, we managed to clarify everything on time.', note: 'B1 concessive clause ("obwohl") + passive past.' },
    es: { target: 'Si tuviera más tiempo libre esta semana, practicaría conversación todos los días.', en: 'If I had more free time this week, I would practice conversation every day.', note: 'B1 imperfect subjunctive + conditional.' },
    fr: { target: 'Bien que ce projet soit exigeant, notre équipe a déjà atteint ses objectifs.', en: 'Although this project is demanding, our team has already reached its goals.', note: 'B1 subjunctive trigger "bien que".' },
    ja: { target: '毎日少しずつ練習すれば、自然な発音が身につくと思います。', en: 'If you practice a little every day, I think you will acquire natural pronunciation.', note: 'B1 conditional ば-form + opinion marker.' },
    hi: { target: 'अगर हम रोज़ अभ्यास करें, तो हमारी भाषा में तेज़ी से सुधार होगा।', en: 'If we practice daily, our language will improve rapidly.', note: 'B1 conditional अगर...तो clause.' },
    en: { target: 'Even though the schedule changed unexpectedly, we managed to finish the presentation on time.', en: 'B1 complex contrast clause with "even though".', note: 'Clear cause-and-contrast flow.' },
  },
  B2: {
    de: { target: 'Aus meiner Sicht überwiegen die langfristigen Vorteile einer mehrsprachigen Ausbildung deutlich.', en: 'From my perspective, the long-term advantages of multilingual education clearly outweigh the drawbacks.', note: 'B2 argumentative discourse marker + nominalization.' },
    es: { target: 'Cabe destacar que la inmersión cultural acelera la comprensión de matices idiomáticos.', en: 'It is worth noting that cultural immersion accelerates understanding of idiomatic nuances.', note: 'B2 formal analytical framing.' },
    fr: { target: 'Il convient de souligner que la maîtrise du registre soutenu renforce la crédibilité professionnelle.', en: 'It is worth emphasizing that mastering formal register strengthens professional credibility.', note: 'B2 formal discourse connector.' },
    ja: { target: '文化的な背景を理解した上で言葉を使うことが、円滑なコミュニケーションにつながります。', en: 'Using words after understanding cultural context leads to smooth communication.', note: 'B2 grammar pattern ～た上で.' },
    hi: { target: 'व्यावहारिक संदर्भ को समझकर बोलने से संवाद अधिक प्रभावशाली और स्वाभाविक बनता है।', en: 'Speaking with an understanding of practical context makes communication more impactful and natural.', note: 'B2 formal vocabulary register.' },
    en: { target: 'Whereas literal translations capture surface meaning, idiomatic fluency relies on pragmatic context.', en: 'B2 contrastive academic sentence.', note: 'Uses "Whereas" + precise register.' },
  },
  C1: {
    de: { target: 'Ungeachtet der anfänglichen Skepsis erwies sich der interdisziplinäre Ansatz als äußerst tragfähig.', en: 'Regardless of the initial skepticism, the interdisciplinary approach proved remarkably viable.', note: 'C1 genitive preposition "ungeachtet" + formal preterite.' },
    es: { target: 'No obstante las discrepancias iniciales, se logró consensuar una propuesta sumamente sólida.', en: 'Notwithstanding the initial discrepancies, a remarkably solid proposal was agreed upon.', note: 'C1 formal concession + impersonal "se".' },
    fr: { target: 'Quoi qu’il en soit des contraintes budgétaires, cette initiative demeure incontournable à long terme.', en: 'Be that as it may regarding budget constraints, this initiative remains indispensable in the long run.', note: 'C1 idiomatic formal framing.' },
    ja: { target: '多様化する社会においては、相手への配慮を欠かさぬ表現力が一層求められている。', en: 'In a diversifying society, expressive skill that never lacks consideration for others is increasingly required.', note: 'C1 literary negative ぬ + formal passive.' },
    hi: { target: 'विविध सांस्कृतिक परिवेश में सूक्ष्म भाषायी संवेदनशीलता ही सार्थक संवाद की आधारशिला है।', en: 'In a diverse cultural environment, subtle linguistic sensitivity is the cornerstone of meaningful dialogue.', note: 'C1 high-register Sanskritized Hindi prose.' },
    en: { target: 'Notwithstanding the nuanced regional variations, the underlying syntactic symmetry remains compelling.', en: 'C1 high-precision academic prose.', note: 'Elevated lexical density and precision.' },
  },
  C2: {
    de: { target: 'Gerade in der feinen Abstufung zwischen Ironie und Diplomatie zeigt sich wahre Sprachbeherrschung.', en: 'Precisely in the subtle gradation between irony and diplomacy does true mastery of language reveal itself.', note: 'C2 stylistic inversion and rhetorical precision.' },
    es: { target: 'Es precisamente en los intersticios del subtexto donde la elocuencia alcanza su máxima expresión.', en: 'It is precisely in the interstices of subtext where eloquence reaches its highest expression.', note: 'C2 literary precision.' },
    fr: { target: 'C’est dans l’art de suggérer sans jamais imposer que réside toute la finesse du discours.', en: 'It is in the art of suggesting without ever imposing that all the finesse of discourse resides.', note: 'C2 rhetorical cleft construction.' },
    ja: { target: '行間を読み解く繊細な感性こそが、言葉を単なる記号から生きた芸術へと昇華させる。', en: 'A delicate sensibility for reading between the lines elevates words from mere symbols into living art.', note: 'C2 literary metaphor and emphasis particle こそ.' },
    hi: { target: 'शब्दों के बीच छिपे अनकहे भावों को सहजता से पकड़ लेना ही भाषा की पराकाष्ठा है।', en: 'Effortlessly grasping the unspoken sentiments hidden between words is the pinnacle of language mastery.', note: 'C2 literary mastery.' },
    en: { target: 'Mastery reveals itself not in ornate vocabulary alone, but in effortless command of tone, cadence, and subtext.', en: 'C2 rhetorical balance and nuance.', note: 'Native-caliber stylistic control.' },
  },
};

export function inferUserCefrLevel(progress?: LanguageProgressData): CEFRLevel {
  const xp = progress?.xp ?? 0;
  if (xp >= 2500) return 'C2';
  if (xp >= 1500) return 'C1';
  if (xp >= 900) return 'B2';
  if (xp >= 450) return 'B1';
  if (xp >= 150) return 'A2';
  return 'A1';
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,!?;:"'()«»„“¿¡।。、！？]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

export function evaluatePronunciation(params: {
  expectedText: string;
  spokenTranscript: string;
  targetLangCode: string;
}): {
  score: number;
  wordBreakdown: Array<{ word: string; matched: boolean }>;
  feedback: string;
  phonologyTip: string;
} {
  const expectedWords = normalizeForMatch(params.expectedText).split(' ').filter(Boolean);
  const spokenNorm = normalizeForMatch(params.spokenTranscript);
  const spokenWords = spokenNorm.split(' ').filter(Boolean);

  if (expectedWords.length === 0 || spokenWords.length === 0) {
    return {
      score: 0,
      wordBreakdown: expectedWords.map((w) => ({ word: w, matched: false })),
      feedback: 'No speech transcript captured yet. Tap the microphone and speak clearly.',
      phonologyTip: PHONOLOGY_TIPS[params.targetLangCode] || PHONOLOGY_TIPS.en,
    };
  }

  const spokenSet = new Set(spokenWords);
  const wordBreakdown = expectedWords.map((word) => {
    const exact = spokenSet.has(word);
    const close =
      exact ||
      spokenWords.some((sw) => {
        const maxDist = word.length <= 3 ? 0 : 1;
        return levenshtein(word, sw) <= maxDist;
      });
    return { word, matched: close };
  });

  const expectedJoined = expectedWords.join(' ');
  const dist = levenshtein(expectedJoined, spokenNorm);
  const maxLen = Math.max(expectedJoined.length, spokenNorm.length, 1);
  const charAccuracy = Math.max(0, 1 - dist / maxLen);
  const wordHits = wordBreakdown.filter((w) => w.matched).length / wordBreakdown.length;
  const score = Math.round((charAccuracy * 0.45 + wordHits * 0.55) * 100);

  const missed = wordBreakdown.filter((w) => !w.matched).map((w) => w.word);
  let feedback: string;
  if (score >= 90) {
    feedback = `Excellent pronunciation (${score}% match). Rhythm and word clarity are crisp.`;
  } else if (score >= 70) {
    feedback = `Good accuracy (${score}% match). ${missed.length > 0 ? `Tighten articulation on: ${missed.join(', ')}.` : 'Keep steady pacing.'}`;
  } else {
    feedback = `Keep practicing (${score}% match). Listen at 0.72x slow speed and repeat: ${missed.slice(0, 4).join(', ') || params.expectedText}.`;
  }

  return {
    score,
    wordBreakdown,
    feedback,
    phonologyTip: PHONOLOGY_TIPS[params.targetLangCode] || PHONOLOGY_TIPS.en,
  };
}

export function generateLocalExercise(params: {
  targetLangCode: string;
  cefrLevel: CEFRLevel;
  progress?: LanguageProgressData;
}): {
  prompt: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  targetSnippet: string;
} {
  const course = getLanguageByCode(params.targetLangCode);
  const mastered = new Set(params.progress?.masteredCards || []);
  const completedGrammar = new Set(params.progress?.completedGrammar || []);

  // Prefer unmastered grammar or flashcards first
  const unmasteredGrammar: GrammarExercise | undefined =
    course.grammar.find((g) => !completedGrammar.has(g.id)) ||
    course.grammar[Math.floor(Math.random() * course.grammar.length)];

  const unmasteredCards: FlashcardItem[] = course.flashcards.filter((c) => !mastered.has(c.id));
  const pool = unmasteredCards.length >= 4 ? unmasteredCards : course.flashcards;

  if (unmasteredGrammar && (params.cefrLevel !== 'A1' || Math.random() > 0.45)) {
    return {
      prompt: `[CEFR ${params.cefrLevel} · ${unmasteredGrammar.topic}] ${unmasteredGrammar.prompt}`,
      options: unmasteredGrammar.options.slice(0, 4),
      correctAnswer: unmasteredGrammar.correctAnswer,
      explanation: unmasteredGrammar.explanation,
      targetSnippet: unmasteredGrammar.audioSentence,
    };
  }

  const chosen = pool[Math.floor(Math.random() * pool.length)];
  const distractors = course.flashcards
    .filter((c) => c.id !== chosen.id)
    .slice(0, 3)
    .map((c) => c.meaning);
  const options = [chosen.meaning, ...distractors].sort(() => Math.random() - 0.5);

  return {
    prompt: `[CEFR ${params.cefrLevel} Vocabulary] What is the meaning of "${chosen.term}" (${chosen.ipa})?`,
    options,
    correctAnswer: chosen.meaning,
    explanation: `"${chosen.term}" (${chosen.partOfSpeech}) means "${chosen.meaning}". Example: "${chosen.exampleTarget}" — "${chosen.exampleEnglish}".`,
    targetSnippet: chosen.exampleTarget,
  };
}

const FRIENDLY_CONFUSION_OPENERS: Record<string, string> = {
  hi: 'कोई बात नहीं दोस्त! मैं बहुत ही आसान हिंदी में समझाता हूँ 😊',
  en: 'No worries at all friend! Let me explain this super simply 😊',
  es: '¡No te preocupes amigo! Te lo explico de forma muy sencilla 😊',
  fr: 'Pas de souci mon ami ! Je t’explique ça très simplement 😊',
  de: 'Kein Problem, mein Freund! Ich erkläre es dir ganz einfach 😊',
  ja: '大丈夫ですよ！とてもわかりやすく説明しますね 😊',
  zh: '没关系，朋友！我用最简单的话给你讲清楚 😊',
  ko: '괜찮아요! 아주 쉽고 친절하게 설명해 드릴게요 😊',
  ar: 'لا تقلق يا صديقي! سأشرح لك هذا ببساطة وبود 😊',
  it: 'Nessun problema amico! Te lo spiego in modo semplicissimo 😊',
  pt: 'Sem problemas, amigo! Vou explicar de um jeito bem fácil 😊',
  ru: 'Не переживай, друг! Сейчас объясню очень просто и понятно 😊',
  tr: 'Hiç sorun değil arkadaşım! Sana çok basitçe anlatayım 😊',
  nl: 'Geen probleem hoor! Ik leg het je heel rustig en simpel uit 😊',
  sv: 'Ingen fara alls! Jag förklarar det superenkelt för dig 😊',
};

function isConfusionOrHelpQuery(lower: string): boolean {
  return (
    lower.includes('samajh') ||
    lower.includes('nahi') ||
    lower.includes('matlab') ||
    lower.includes('kya') ||
    lower.includes('kaise') ||
    lower.includes("don't understand") ||
    lower.includes('do not understand') ||
    lower.includes('did not understand') ||
    lower.includes('explain') ||
    lower.includes('simple') ||
    lower.includes('confused') ||
    lower.includes('mean') ||
    lower.includes('help')
  );
}

export function runOfflinePiryasCoach(params: {
  message: string;
  knownLanguageCode: string;
  targetLanguageCode: string;
  mode: CoachMode;
  cefrLevel: CEFRLevel;
  progress?: LanguageProgressData;
}): SmartCoachResponse {
  const known = getLanguageByCode(params.knownLanguageCode);
  const target = getLanguageByCode(params.targetLanguageCode);
  const cleanMsg = params.message.trim();
  const lower = cleanMsg.toLowerCase();

  const matchedCard = target.flashcards.find(
    (c) =>
      lower.includes(c.term.toLowerCase()) ||
      lower.includes(c.meaning.toLowerCase()) ||
      (c.romanization && lower.includes(c.romanization.toLowerCase()))
  );
  const matchedGrammar = target.grammar.find(
    (g) =>
      lower.includes(g.topic.toLowerCase()) ||
      lower.includes(g.correctAnswer.toLowerCase())
  );

  const cefrBank = CEFR_SCENARIO_PHRASES[params.cefrLevel];
  const scenario = cefrBank[target.code] || cefrBank.en;
  const phonologyTip = PHONOLOGY_TIPS[target.code] || PHONOLOGY_TIPS.en;
  const friendlyOpener =
    FRIENDLY_CONFUSION_OPENERS[known.code] || FRIENDLY_CONFUSION_OPENERS.en;

  // Bilingual friendly fallback if user doesn't understand target language
  if (isConfusionOrHelpQuery(lower)) {
    const knownCard = known.flashcards[0];
    const targetPhrase = matchedCard ? matchedCard.exampleTarget : scenario.target;
    const targetWord = matchedCard ? matchedCard.term : target.flashcards[0]?.term || scenario.target;
    const knownMeaning = matchedCard ? matchedCard.meaning : scenario.en;

    const hindiBridge =
      known.code === 'hi'
        ? `\nआसान मतलब (${target.name} → हिंदी):\n• मुख्य वाक्य: "${targetPhrase}"\n• आसान अर्थ: "${knownMeaning}"\n• याद रखने का तरीका: पहले छोटे शब्द "${targetWord}" को धीरे बोलकर अभ्यास करें — आप बहुत अच्छा कर रहे हैं!`
        : `\nSimple ${known.name} Breakdown:\n• Target Phrase: "${targetPhrase}"\n• Easy Meaning: "${knownMeaning}" (${knownCard ? `like "${knownCard.term}"` : 'everyday polite use'})\n• Friendly Tip: Practice speaking slowly word-by-word — you're doing great!`;

    return {
      reply: `${friendlyOpener}${hindiBridge}`,
      englishMeaning: knownMeaning,
      targetSnippet: targetPhrase,
      grammarFeedback: `Switched cleanly to ${known.name} so you feel comfortable!`,
      cefrLevel: params.cefrLevel,
      engineSource: 'local_offline',
    };
  }

  if (params.mode === 'exercise_gen' || lower.includes('quiz') || lower.includes('exercise') || lower.includes('drill')) {
    const drill = generateLocalExercise({
      targetLangCode: target.code,
      cefrLevel: params.cefrLevel,
      progress: params.progress,
    });
    return {
      reply: `Hey friend! Here is a quick ${params.cefrLevel} ${target.name} practice drill:\n\n${drill.prompt}`,
      englishMeaning: drill.explanation,
      targetSnippet: drill.targetSnippet,
      followUpExercise: {
        prompt: drill.prompt,
        options: drill.options,
        correctAnswer: drill.correctAnswer,
        explanation: drill.explanation,
      },
      cefrLevel: params.cefrLevel,
      engineSource: 'local_offline',
    };
  }

  if (params.mode === 'grammar_check') {
    const issues: string[] = [];
    if (cleanMsg.length > 0 && cleanMsg[0] === cleanMsg[0].toLowerCase() && /[a-z]/i.test(cleanMsg[0])) {
      issues.push('Start sentences with a capital letter in Latin-script languages.');
    }
    if (!/[.!?।。！？]$/.test(cleanMsg)) {
      issues.push('Add closing punctuation (. ? !) for complete sentence rhythm.');
    }
    if (target.code === 'de' && /\b(ich|du|er|sie|wir)\b/i.test(cleanMsg) && cleanMsg.split(/\s+/).length >= 3) {
      issues.push('Remember German V2 rule: the conjugated verb stays in position 2 in main clauses.');
    }
    if (target.code === 'es' && /\b(soy|estoy)\b/i.test(cleanMsg)) {
      issues.push('Check ser vs estar: use "ser" for identity/traits and "estar" for location/temporary states.');
    }
    if (target.code === 'fr' && /\b(je|tu|il|elle|nous|vous)\b/i.test(cleanMsg)) {
      issues.push('Verify subject-verb agreement and liaison before vowel-initial words.');
    }

    const grammarFeedback =
      issues.length > 0
        ? `Friendly Tip (${params.cefrLevel}): ${issues.join(' ')}`
        : `Awesome! Structure looks clean for CEFR ${params.cefrLevel}! Try saying: "${scenario.target}".`;

    return {
      reply: `Great effort! (${known.name} → ${target.name} · ${params.cefrLevel}):\n${grammarFeedback}\n\nNatural phrasing: "${scenario.target}"`,
      englishMeaning: scenario.en,
      targetSnippet: scenario.target,
      grammarFeedback,
      cefrLevel: params.cefrLevel,
      engineSource: 'local_offline',
    };
  }

  if (params.mode === 'differences' || lower.includes('difference') || lower.includes('vs') || lower.includes('formal')) {
    const cardNote = matchedCard
      ? `"${matchedCard.term}" (${matchedCard.ipa}) means "${matchedCard.meaning}". Culture tip: ${matchedCard.culturalNote}`
      : `In ${target.name} (${params.cefrLevel}), polite address differs from casual talk with friends: compare "${scenario.target}" (${scenario.note}).`;

    return {
      reply: `Happy to compare (${known.name} ↔ ${target.name} · ${params.cefrLevel}):\n${cardNote}\n\nSound tip: ${phonologyTip}`,
      englishMeaning: matchedCard ? `${matchedCard.term} = ${matchedCard.meaning} (${matchedCard.exampleEnglish})` : scenario.en,
      targetSnippet: matchedCard ? matchedCard.exampleTarget : scenario.target,
      cefrLevel: params.cefrLevel,
      engineSource: 'local_offline',
    };
  }

  if (matchedCard) {
    return {
      reply: `Nice pick! "${matchedCard.term}" [${matchedCard.ipa}] is a ${matchedCard.partOfSpeech} meaning "${matchedCard.meaning}".\nTry saying: "${matchedCard.exampleTarget}"\nTip: ${matchedCard.culturalNote}`,
      englishMeaning: matchedCard.exampleEnglish,
      targetSnippet: matchedCard.exampleTarget,
      cefrLevel: params.cefrLevel,
      engineSource: 'local_offline',
    };
  }

  if (matchedGrammar) {
    return {
      reply: `Easy Grammar Guide (${matchedGrammar.topic} · ${params.cefrLevel}): ${matchedGrammar.explanation}\nPractice: ${matchedGrammar.prompt}`,
      englishMeaning: `Correct answer: ${matchedGrammar.correctAnswer}`,
      targetSnippet: matchedGrammar.audioSentence,
      grammarFeedback: matchedGrammar.explanation,
      cefrLevel: params.cefrLevel,
      engineSource: 'local_offline',
    };
  }

  return {
    reply: `Hey friend! Let's practice ${target.name} together (CEFR ${params.cefrLevel}):\n"${scenario.target}"\n\nQuick friendly note in ${known.name}: ${scenario.note} (Need simpler ${known.name}? Just ask!)`,
    englishMeaning: scenario.en,
    targetSnippet: scenario.target,
    cefrLevel: params.cefrLevel,
    engineSource: 'local_offline',
  };
}

export function buildDailyRecommendations(
  profile: UserProfile,
  progressMap: Record<string, LanguageProgressData>
): DailyRecommendation[] {
  const lang = getLanguageByCode(profile.activeLanguage);
  const progress = progressMap[profile.activeLanguage];
  const currentCefr = inferUserCefrLevel(progress);
  const masteredCount = progress?.masteredCards.length || 0;
  const grammarCount = progress?.completedGrammar.length || 0;
  const remainingDaily = Math.max(0, profile.dailyGoal - profile.dailyXpToday);

  const recs: DailyRecommendation[] = [];

  if (remainingDaily > 0) {
    recs.push({
      id: 'rec-daily-goal',
      title: `Earn ${remainingDaily} more XP to protect your ${profile.streak}-day streak`,
      reason: `You are at ${profile.dailyXpToday}/${profile.dailyGoal} XP today in ${lang.name}. One Guided Path or 2 drills will lock in today's goal.`,
      cefrLevel: currentCefr,
      actionType: 'path',
      xpPotential: remainingDaily,
    });
  } else {
    recs.push({
      id: 'rec-stretch-cefr',
      title: `Daily Goal Complete! Push into CEFR ${currentCefr} speaking drills`,
      reason: `Your ${lang.name} baseline is strong today. Practice live pronunciation scoring with Piryas AI Coach.`,
      cefrLevel: currentCefr,
      actionType: 'speaking',
      xpPotential: 40,
    });
  }

  if (masteredCount < lang.flashcards.length) {
    const nextCard = lang.flashcards.find((c) => !progress?.masteredCards.includes(c.id)) || lang.flashcards[0];
    recs.push({
      id: 'rec-vocab',
      title: `Master "${nextCard.term}" (${nextCard.meaning}) + ${lang.flashcards.length - masteredCount} remaining words`,
      reason: `Spaced vocabulary review strengthens active recall in ${lang.name} (${masteredCount}/${lang.flashcards.length} mastered).`,
      cefrLevel: currentCefr,
      actionType: 'flashcards',
      xpPotential: 20,
    });
  }

  if (grammarCount < lang.grammar.length) {
    const nextGram = lang.grammar.find((g) => !progress?.completedGrammar.includes(g.id)) || lang.grammar[0];
    recs.push({
      id: 'rec-grammar',
      title: `Drill "${nextGram.topic}" in ${lang.name} Grammar`,
      reason: `You have completed ${grammarCount}/${lang.grammar.length} core grammar patterns for ${lang.name}.`,
      cefrLevel: currentCefr,
      actionType: 'grammar',
      xpPotential: 25,
    });
  }

  return recs.slice(0, 3);
}
