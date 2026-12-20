import type { LanguageCourse } from '../types/piryas';

const LANGUAGES_PART_1: LanguageCourse[] = [
	{
		code: "en",
		bcp47: "en-US",
		name: "English",
		nativeName: "English",
		family: "European",
		script: "Latin",
		cefrRange: "A1–C2",
		speakers: "1.5B+",
		greeting: "Hello, welcome!",
		voiceHint: "Kore",
		flashcards: [
			{
				id: "en-fc-1",
				term: "Could you please help me?",
				ipa: "/kʊd juː pliːz hɛlp miː/",
				meaning: "Polite request for assistance",
				partOfSpeech: "phrase",
				exampleTarget: "Excuse me, could you please help me find the station?",
				exampleEnglish: "Excuse me, could you please help me find the station?",
				culturalNote: "Adding \"could you please\" softens requests in both casual and formal settings."
			},
			{
				id: "en-fc-2",
				term: "Gratitude",
				ipa: "/ˈɡrætɪtjuːd/",
				meaning: "Deep appreciation and thankfulness",
				partOfSpeech: "noun",
				exampleTarget: "I express my gratitude for your guidance.",
				exampleEnglish: "I express my gratitude for your guidance.",
				culturalNote: "Used often in speeches, letters, and thoughtful conversations."
			},
			{
				id: "en-fc-3",
				term: "Schedule",
				ipa: "/ˈskɛdʒuːl/",
				meaning: "Planned timetable of events",
				partOfSpeech: "noun",
				exampleTarget: "Our meeting is on the morning schedule.",
				exampleEnglish: "Our meeting is on the morning schedule.",
				culturalNote: "American English uses /skɛdʒuːl/, while British English uses /ʃɛdjuːl/."
			},
			{
				id: "en-fc-4",
				term: "Collaborate",
				ipa: "/kəˈlæbəreɪt/",
				meaning: "Work together toward a shared goal",
				partOfSpeech: "verb",
				exampleTarget: "Teams collaborate effectively when goals are clear.",
				exampleEnglish: "Teams collaborate effectively when goals are clear.",
				culturalNote: "Common across workplace, academic, and community projects."
			}
		],
		grammar: [
			{
				id: "en-gr-1",
				type: "fill_blank",
				topic: "Polite Modal Requests",
				prompt: "Complete the polite request: \"___ I have a glass of water, please?\"",
				targetTemplate: "___ I have a glass of water, please?",
				options: [
					"May",
					"Must",
					"Does",
					"Have"
				],
				correctAnswer: "May",
				explanation: "\"May I\" is standard polite English for asking permission or ordering.",
				audioSentence: "May I have a glass of water, please?"
			},
			{
				id: "en-gr-2",
				type: "sentence_builder",
				topic: "Present Continuous",
				prompt: "Arrange the words to express an action happening right now.",
				options: [
					"am",
					"English",
					"I",
					"today",
					"practicing"
				],
				correctAnswer: "I am practicing English today",
				orderedTokens: [
					"I",
					"am",
					"practicing",
					"English",
					"today"
				],
				explanation: "Subject + \"am\" + verb-ing forms the present continuous tense.",
				audioSentence: "I am practicing English today"
			},
			{
				id: "en-gr-3",
				type: "multiple_choice",
				topic: "Prepositions of Time",
				prompt: "Choose the right preposition: \"The train arrives ___ 9:00 AM.\"",
				options: [
					"at",
					"on",
					"in",
					"by of"
				],
				correctAnswer: "at",
				explanation: "Use \"at\" for exact clock times.",
				audioSentence: "The train arrives at 9:00 AM."
			}
		]
	},
	{
		code: "hi",
		bcp47: "hi-IN",
		name: "Hindi",
		nativeName: "हिन्दी",
		family: "Middle East & South Asia",
		script: "Devanagari",
		cefrRange: "A1–C2",
		speakers: "600M+",
		greeting: "नमस्ते, स्वागत है!",
		voiceHint: "Zephyr",
		flashcards: [
			{
				id: "hi-fc-1",
				term: "नमस्ते",
				romanization: "Namaste",
				ipa: "/nəməsteː/",
				meaning: "Hello / Respectful greeting",
				partOfSpeech: "greeting",
				exampleTarget: "नमस्ते, आज आप कैसे हैं?",
				exampleRomanization: "Namaste, aaj aap kaise hain?",
				exampleEnglish: "Hello, how are you today?",
				culturalNote: "Appropriate at any time of day with elders, peers, and hosts."
			},
			{
				id: "hi-fc-2",
				term: "धन्यवाद",
				romanization: "Dhanyavaad",
				ipa: "/d̪ʱənjəʋaːd̪/",
				meaning: "Thank you",
				partOfSpeech: "noun",
				exampleTarget: "आपकी मदद के लिए बहुत धन्यवाद।",
				exampleRomanization: "Aapki madad ke liye bahut dhanyavaad.",
				exampleEnglish: "Thank you very much for your help.",
				culturalNote: "Warm and respectful; \"शुक्रिया\" (Shukriya) is also common in daily speech."
			},
			{
				id: "hi-fc-3",
				term: "कृपया",
				romanization: "Kripaya",
				ipa: "/krɪpəjaː/",
				meaning: "Please",
				partOfSpeech: "adverb",
				exampleTarget: "कृपया मुझे एक टिकट दें।",
				exampleRomanization: "Kripaya mujhe ek ticket dein.",
				exampleEnglish: "Please give me one ticket.",
				culturalNote: "Placed at the start of polite requests."
			},
			{
				id: "hi-fc-4",
				term: "अभ्यास",
				romanization: "Abhyaas",
				ipa: "/əbʱjaːs/",
				meaning: "Practice / Regular study",
				partOfSpeech: "noun",
				exampleTarget: "रोज़ अभ्यास करने से भाषा आसान होती है।",
				exampleRomanization: "Roz abhyaas karne se bhasha aasaan hoti hai.",
				exampleEnglish: "Daily practice makes language learning easy.",
				culturalNote: "Core concept in music, academics, and language mastery."
			}
		],
		grammar: [
			{
				id: "hi-gr-1",
				type: "fill_blank",
				topic: "Polite Pronouns (आप)",
				prompt: "Complete the respectful greeting: \"___ कैसे हैं?\" (How are you?)",
				options: [
					"आप",
					"यह",
					"कब",
					"कौन"
				],
				correctAnswer: "आप",
				explanation: "\"आप\" (aap) is the polite form of \"you\" paired with \"हैं\".",
				audioSentence: "आप कैसे हैं?"
			},
			{
				id: "hi-gr-2",
				type: "sentence_builder",
				topic: "SOV Word Order",
				prompt: "Build the Hindi sentence for \"I am learning Hindi\".",
				options: [
					"सीख",
					"हूँ",
					"मैं",
					"रहा",
					"हिन्दी"
				],
				correctAnswer: "मैं हिन्दी सीख रहा हूँ",
				orderedTokens: [
					"मैं",
					"हिन्दी",
					"सीख",
					"रहा",
					"हूँ"
				],
				explanation: "Hindi places the verb at the end (Subject–Object–Verb).",
				audioSentence: "मैं हिन्दी सीख रहा हूँ"
			},
			{
				id: "hi-gr-3",
				type: "multiple_choice",
				topic: "Postpositions",
				prompt: "Which postposition means \"for\" in \"मदद के ___ धन्यवाद\"?",
				options: [
					"लिए",
					"पर",
					"नीचे",
					"बीच"
				],
				correctAnswer: "लिए",
				explanation: "\"के लिए\" translates to \"for\".",
				audioSentence: "मदद के लिए धन्यवाद।"
			}
		]
	},
	{
		code: "es",
		bcp47: "es-ES",
		name: "Spanish",
		nativeName: "Español",
		family: "European",
		script: "Latin",
		cefrRange: "A1–C2",
		speakers: "560M+",
		greeting: "¡Hola, bienvenido!",
		voiceHint: "Puck",
		flashcards: [
			{
				id: "es-fc-1",
				term: "Buenos días",
				ipa: "/ˈbwenos ˈdi.as/",
				meaning: "Good morning",
				partOfSpeech: "phrase",
				exampleTarget: "Buenos días, ¿cómo está usted hoy?",
				exampleEnglish: "Good morning, how are you today?",
				culturalNote: "Used until midday across Spain and Latin America."
			},
			{
				id: "es-fc-2",
				term: "Por favor",
				ipa: "/poɾ faˈβoɾ/",
				meaning: "Please",
				partOfSpeech: "phrase",
				exampleTarget: "Un café con leche, por favor.",
				exampleEnglish: "A coffee with milk, please.",
				culturalNote: "Essential at cafés, markets, and transit counters."
			},
			{
				id: "es-fc-3",
				term: "Estación",
				ipa: "/estaˈθjon/",
				meaning: "Station",
				partOfSpeech: "noun",
				exampleTarget: "¿Dónde está la estación de tren?",
				exampleEnglish: "Where is the train station?",
				culturalNote: "Notice the accent mark on the ó indicating final-syllable stress."
			},
			{
				id: "es-fc-4",
				term: "Aprender",
				ipa: "/apɾenˈdeɾ/",
				meaning: "To learn",
				partOfSpeech: "verb",
				exampleTarget: "Quiero aprender español todos los días.",
				exampleEnglish: "I want to learn Spanish every day.",
				culturalNote: "Regular -er infinitive verb."
			}
		],
		grammar: [
			{
				id: "es-gr-1",
				type: "fill_blank",
				topic: "Ser vs. Estar (Location)",
				prompt: "Complete location: \"La estación ___ cerca del parque.\"",
				options: ["está", "es", "son", "soy"],
				correctAnswer: "está",
				explanation: "Physical location always uses \"estar\" (está), never \"ser\".",
				audioSentence: "La estación está cerca del parque."
			},
			{
				id: "es-gr-2",
				type: "sentence_builder",
				topic: "Polite Café Order",
				prompt: "Assemble: \"Water please, thank you\".",
				options: ["gracias", "por", "Agua", "favor"],
				correctAnswer: "Agua por favor gracias",
				orderedTokens: ["Agua", "por", "favor", "gracias"],
				explanation: "\"Por favor\" follows the requested item naturally.",
				audioSentence: "Agua por favor, gracias."
			},
			{
				id: "es-gr-3",
				type: "multiple_choice",
				topic: "Gender Agreement",
				prompt: "Select the matching article: \"___ libro nuevo\" (the new book).",
				options: ["El", "La", "Las", "Unas"],
				correctAnswer: "El",
				explanation: "\"Libro\" is masculine singular, so it takes \"El\".",
				audioSentence: "El libro nuevo."
			}
		]
	},
	{
		code: "fr",
		bcp47: "fr-FR",
		name: "French",
		nativeName: "Français",
		family: "European",
		script: "Latin",
		cefrRange: "A1–C2",
		speakers: "310M+",
		greeting: "Bonjour, bienvenue !",
		voiceHint: "Kore",
		flashcards: [
			{
				id: "fr-fc-1",
				term: "Bonjour",
				ipa: "/bɔ̃.ʒuʁ/",
				meaning: "Hello / Good day",
				partOfSpeech: "greeting",
				exampleTarget: "Bonjour, je voudrais un billet.",
				exampleEnglish: "Hello, I would like a ticket.",
				culturalNote: "Always greet shopkeepers with \"Bonjour\" before asking a question."
			},
			{
				id: "fr-fc-2",
				term: "Merci beaucoup",
				ipa: "/mɛʁ.si bo.ku/",
				meaning: "Thank you very much",
				partOfSpeech: "phrase",
				exampleTarget: "Merci beaucoup pour votre aide.",
				exampleEnglish: "Thank you very much for your help.",
				culturalNote: "Warm everyday expression of gratitude."
			},
			{
				id: "fr-fc-3",
				term: "S'il vous plaît",
				ipa: "/sil vu plɛ/",
				meaning: "Please (polite)",
				partOfSpeech: "phrase",
				exampleTarget: "Un verre d'eau, s'il vous plaît.",
				exampleEnglish: "A glass of water, please.",
				culturalNote: "Use \"vous\" form with strangers and service staff."
			},
			{
				id: "fr-fc-4",
				term: "Bibliothèque",
				ipa: "/bi.bli.jɔ.tɛk/",
				meaning: "Library",
				partOfSpeech: "noun",
				exampleTarget: "Je lis un livre à la bibliothèque.",
				exampleEnglish: "I am reading a book at the library.",
				culturalNote: "Note: \"librairie\" means bookshop, while \"bibliothèque\" is library."
			}
		],
		grammar: [
			{
				id: "fr-gr-1",
				type: "fill_blank",
				topic: "Polite Conditionals",
				prompt: "Complete: \"Je ___ parler français avec confiance.\" (I would like)",
				options: ["voudrais", "suis", "as", "fais"],
				correctAnswer: "voudrais",
				explanation: "\"Je voudrais\" (I would like) is the polite conditional form of vouloir.",
				audioSentence: "Je voudrais parler français avec confiance."
			},
			{
				id: "fr-gr-2",
				type: "sentence_builder",
				topic: "Word Order",
				prompt: "Build: \"I am learning French\".",
				options: ["le", "français", "J'apprends"],
				correctAnswer: "J'apprends le français",
				orderedTokens: ["J'apprends", "le", "français"],
				explanation: "\"Je\" elides to \"J'\" before a vowel sound.",
				audioSentence: "J'apprends le français"
			},
			{
				id: "fr-gr-3",
				type: "multiple_choice",
				topic: "Definite Articles",
				prompt: "Pick the article for \"___ gare\" (the train station, feminine).",
				options: ["la", "le", "un", "du"],
				correctAnswer: "la",
				explanation: "\"Gare\" is feminine singular, taking \"la\".",
				audioSentence: "La gare est tout droit."
			}
		]
	},
	{
		code: "de",
		bcp47: "de-DE",
		name: "German",
		nativeName: "Deutsch",
		family: "European",
		script: "Latin",
		cefrRange: "A1–C2",
		speakers: "130M+",
		greeting: "Hallo, willkommen!",
		voiceHint: "Charon",
		flashcards: [
			{
				id: "de-fc-1",
				term: "Guten Tag",
				ipa: "/ˈɡuːtn̩ taːk/",
				meaning: "Good day / Hello",
				partOfSpeech: "greeting",
				exampleTarget: "Guten Tag, wie geht es Ihnen?",
				exampleEnglish: "Good day, how are you?",
				culturalNote: "Polite standard daytime greeting in Germany, Austria, and Switzerland."
			},
			{
				id: "de-fc-2",
				term: "Danke schön",
				ipa: "/ˈdaŋkə ʃøːn/",
				meaning: "Thank you kindly",
				partOfSpeech: "phrase",
				exampleTarget: "Danke schön für Ihre schnelle Hilfe.",
				exampleEnglish: "Thank you kindly for your quick help.",
				culturalNote: "Replied to politely with \"Bitte schön\" (You are welcome)."
			},
			{
				id: "de-fc-3",
				term: "Fahrkarte",
				ipa: "/ˈfaːɐ̯ˌkaʁtə/",
				meaning: "Travel ticket",
				partOfSpeech: "noun",
				exampleTarget: "Ich brauche eine Fahrkarte nach Berlin.",
				exampleEnglish: "I need a ticket to Berlin.",
				culturalNote: "Compound noun combining fahren (travel) + Karte (card)."
			},
			{
				id: "de-fc-4",
				term: "Verstehen",
				ipa: "/fɛɐ̯ˈʃteːən/",
				meaning: "To understand",
				partOfSpeech: "verb",
				exampleTarget: "Ich verstehe den Satz jetzt gut.",
				exampleEnglish: "I understand the sentence well now.",
				culturalNote: "Inseparable prefix \"ver-\" stays attached in all conjugations."
			}
		],
		grammar: [
			{
				id: "de-gr-1",
				type: "fill_blank",
				topic: "V2 Verb Placement",
				prompt: "Complete: \"Heute ___ ich Deutsch.\" (Today I am learning German)",
				options: ["lerne", "lernen", "lernt", "gelernt"],
				correctAnswer: "lerne",
				explanation: "In German main clauses, the conjugated verb always sits in position 2.",
				audioSentence: "Heute lerne ich Deutsch."
			},
			{
				id: "de-gr-2",
				type: "sentence_builder",
				topic: "Basic Declarative Order",
				prompt: "Arrange: \"The water is fresh\".",
				options: ["ist", "frisch", "Wasser"],
				correctAnswer: "Das Wasser ist frisch",
				orderedTokens: ["Das", "Wasser", "ist", "frisch"],
				explanation: "German neuter nouns use \"das\" as the definite article.",
				audioSentence: "Das Wasser ist frisch."
			},
			{
				id: "de-gr-3",
				type: "multiple_choice",
				topic: "Noun Gender",
				prompt: "Choose the correct article: \"___ Bahnhof\" (the station).",
				options: ["Der", "Die", "Das", "Ein"],
				correctAnswer: "Der",
				explanation: "\"Bahnhof\" is masculine, so it takes \"der\".",
				audioSentence: "Der Bahnhof ist dort."
			}
		]
	},
	{
		code: "ja",
		bcp47: "ja-JP",
		name: "Japanese",
		nativeName: "日本語",
		family: "East Asian",
		script: "Kanji / Kana",
		cefrRange: "A1–C2",
		speakers: "125M+",
		greeting: "こんにちは、ようこそ！",
		voiceHint: "Zephyr",
		flashcards: [
			{
				id: "ja-fc-1",
				term: "こんにちは",
				romanization: "Konnichiwa",
				ipa: "/koɲɲitɕiɰa/",
				meaning: "Hello / Good afternoon",
				partOfSpeech: "greeting",
				exampleTarget: "こんにちは、お元気ですか。",
				exampleRomanization: "Konnichiwa, o-genki desu ka.",
				exampleEnglish: "Hello, how are you?",
				culturalNote: "Spoken warmly from late morning through early evening."
			},
			{
				id: "ja-fc-2",
				term: "ありがとうございます",
				romanization: "Arigatou gozaimasu",
				ipa: "/aɾiɡatoː ɡozaimasɯ/",
				meaning: "Thank you very much",
				partOfSpeech: "phrase",
				exampleTarget: "助けてくれてありがとうございます。",
				exampleRomanization: "Tasukete kurete arigatou gozaimasu.",
				exampleEnglish: "Thank you very much for helping me.",
				culturalNote: "Adding \"gozaimasu\" keeps gratitude polite with everyone."
			},
			{
				id: "ja-fc-3",
				term: "切符",
				romanization: "Kippu",
				ipa: "/kipːɯ/",
				meaning: "Ticket",
				partOfSpeech: "noun",
				exampleTarget: "駅の窓口で切符を買います。",
				exampleRomanization: "Eki no madoguchi de kippu o kaimasu.",
				exampleEnglish: "I buy a ticket at the station counter.",
				culturalNote: "Used for trains, buses, and museum entry."
			},
			{
				id: "ja-fc-4",
				term: "お願いします",
				romanization: "Onegaishimasu",
				ipa: "/oneɡaiɕimasɯ/",
				meaning: "Please (requesting service)",
				partOfSpeech: "phrase",
				exampleTarget: "お水を一つお願いします。",
				exampleRomanization: "O-mizu o hitotsu onegaishimasu.",
				exampleEnglish: "One water, please.",
				culturalNote: "Indispensable when ordering or asking for assistance."
			}
		],
		grammar: [
			{
				id: "ja-gr-1",
				type: "fill_blank",
				topic: "Topic Particle は",
				prompt: "Complete: \"わたし ___ 学生です。\" (I am a student)",
				options: [
					"は",
					"に",
					"で",
					"から"
				],
				correctAnswer: "は",
				explanation: "The particle は (pronounced \"wa\") marks the topic of the sentence.",
				audioSentence: "わたしは学生です。"
			},
			{
				id: "ja-gr-2",
				type: "sentence_builder",
				topic: "Polite Question Ending",
				prompt: "Arrange: \"Where is the station?\"",
				options: [
					"ですか",
					"どこ",
					"駅は"
				],
				correctAnswer: "駅は どこ ですか",
				orderedTokens: [
					"駅は",
					"どこ",
					"ですか"
				],
				explanation: "Ending with \"ですか\" (desu ka) turns a statement into a polite question.",
				audioSentence: "駅はどこですか"
			},
			{
				id: "ja-gr-3",
				type: "multiple_choice",
				topic: "Object Particle を",
				prompt: "Which particle marks the direct object of a verb like \"buy\" (買います)?",
				options: [
					"を (o)",
					"も (mo)",
					"へ (e)",
					"と (to)"
				],
				correctAnswer: "を (o)",
				explanation: "を (o) directly follows the noun being acted upon.",
				audioSentence: "本を読みます。"
			}
		]
	},
	{
		code: "zh",
		bcp47: "zh-CN",
		name: "Chinese",
		nativeName: "中文",
		family: "East Asian",
		script: "Hanzi",
		cefrRange: "A1–C2",
		speakers: "1.1B+",
		greeting: "你好，欢迎！",
		voiceHint: "Kore",
		flashcards: [
			{
				id: "zh-fc-1",
				term: "你好",
				romanization: "Nǐ hǎo",
				ipa: "/ni˨˩ xɑʊ˨˩/",
				meaning: "Hello",
				partOfSpeech: "greeting",
				exampleTarget: "你好，很高兴认识你！",
				exampleRomanization: "Nǐ hǎo, hěn gāoxìng rènshi nǐ!",
				exampleEnglish: "Hello, nice to meet you!",
				culturalNote: "Add \"您\" (nín hǎo) for elders, teachers, or formal hosts."
			},
			{
				id: "zh-fc-2",
				term: "谢谢",
				romanization: "Xièxie",
				ipa: "/ɕjɛ˥˩ ɕjɛ/",
				meaning: "Thank you",
				partOfSpeech: "verb",
				exampleTarget: "谢谢你的帮助。",
				exampleRomanization: "Xièxie nǐ de bāngzhù.",
				exampleEnglish: "Thank you for your help.",
				culturalNote: "Common reply is \"不客气\" (bú kèqi — you are welcome)."
			},
			{
				id: "zh-fc-3",
				term: "请问",
				romanization: "Qǐngwèn",
				ipa: "/tɕʰiŋ˨˩ wən˥˩/",
				meaning: "Excuse me, may I ask...",
				partOfSpeech: "phrase",
				exampleTarget: "请问，火车站在哪里？",
				exampleRomanization: "Qǐngwèn, huǒchēzhàn zài nǎlǐ?",
				exampleEnglish: "Excuse me, where is the train station?",
				culturalNote: "Polite opener before asking directions or questions."
			},
			{
				id: "zh-fc-4",
				term: "学习",
				romanization: "Xuéxí",
				ipa: "/ɕyɛ˧˥ ɕi˧˥/",
				meaning: "To study / learn",
				partOfSpeech: "verb",
				exampleTarget: "我每天都学习中文。",
				exampleRomanization: "Wǒ měitiān dōu xuéxí Zhōngwén.",
				exampleEnglish: "I study Chinese every day.",
				culturalNote: "Mandarin verbs do not conjugate for person or tense."
			}
		],
		grammar: [
			{
				id: "zh-gr-1",
				type: "fill_blank",
				topic: "Yes/No Question Particle 吗",
				prompt: "Turn into a question: \"你是老师 ___？\" (Are you a teacher?)",
				options: [
					"吗",
					"的",
					"了",
					"和"
				],
				correctAnswer: "吗",
				explanation: "Adding \"吗\" (ma) at the end makes any statement a yes/no question.",
				audioSentence: "你是老师吗？"
			},
			{
				id: "zh-gr-2",
				type: "sentence_builder",
				topic: "SVO Word Order",
				prompt: "Arrange: \"I drink water\".",
				options: [
					"水",
					"我",
					"喝"
				],
				correctAnswer: "我 喝 水",
				orderedTokens: [
					"我",
					"喝",
					"水"
				],
				explanation: "Mandarin follows Subject + Verb + Object word order.",
				audioSentence: "我喝水"
			},
			{
				id: "zh-gr-3",
				type: "multiple_choice",
				topic: "Measure Words",
				prompt: "Which common measure word pairs with \"一杯水\" (a glass of water)?",
				options: [
					"杯 (bēi)",
					"条 (tiáo)",
					"辆 (liàng)",
					"张 (zhāng)"
				],
				correctAnswer: "杯 (bēi)",
				explanation: "杯 (bēi) is the classifier for cups and glasses.",
				audioSentence: "请给我一杯水。"
			}
		]
	},
	{
		code: "sv",
		bcp47: "sv-SE",
		name: "Swedish",
		nativeName: "Svenska",
		family: "European",
		script: "Latin",
		cefrRange: "A1–C2",
		speakers: "10M+",
		greeting: "Hej, välkommen!",
		voiceHint: "Zephyr",
		flashcards: [
			{
				id: "sv-fc-1",
				term: "Hej",
				ipa: "/hɛj/",
				meaning: "Hello / Hi",
				partOfSpeech: "greeting",
				exampleTarget: "Hej, hur mår du idag?",
				exampleEnglish: "Hello, how are you today?",
				culturalNote: "Friendly universal greeting across Sweden."
			},
			{
				id: "sv-fc-2",
				term: "Tack så mycket",
				ipa: "/takː soː ˈmʏkːɛ/",
				meaning: "Thank you very much",
				partOfSpeech: "phrase",
				exampleTarget: "Tack så mycket för hjälpen!",
				exampleEnglish: "Thank you very much for the help!",
				culturalNote: "Warm response: \"Varsågod\" (You are welcome)."
			},
			{
				id: "sv-fc-3",
				term: "Snälla / Tack",
				ipa: "/ˈsnɛlːa/",
				meaning: "Please",
				partOfSpeech: "adverb",
				exampleTarget: "Ett glas vatten, tack.",
				exampleEnglish: "A glass of water, please.",
				culturalNote: "\"Tack\" at the end of a request functions naturally as \"please\"."
			},
			{
				id: "sv-fc-4",
				term: "Lära sig",
				ipa: "/ˈlæːra sɛj/",
				meaning: "To learn",
				partOfSpeech: "verb",
				exampleTarget: "Jag tycker om att lära mig svenska.",
				exampleEnglish: "I enjoy learning Swedish.",
				culturalNote: "Reflexive pronoun changes by person (\"mig\" for I)."
			}
		],
		grammar: [
			{
				id: "sv-gr-1",
				type: "fill_blank",
				topic: "Present Tense -ar / -er",
				prompt: "Complete: \"Jag ___ vatten nu.\" (I drink water now)",
				options: [
					"dricker",
					"drack",
					"druckit",
					"drick"
				],
				correctAnswer: "dricker",
				explanation: "Swedish present tense stays identical across all persons.",
				audioSentence: "Jag dricker vatten nu."
			},
			{
				id: "sv-gr-2",
				type: "sentence_builder",
				topic: "V2 Rule",
				prompt: "Arrange: \"The train arrives today\".",
				options: [
					"idag",
					"kommer",
					"Tåget"
				],
				correctAnswer: "Tåget kommer idag",
				orderedTokens: [
					"Tåget",
					"kommer",
					"idag"
				],
				explanation: "Definite suffix \"-et\" attaches directly to \"tåg\" (the train).",
				audioSentence: "Tåget kommer idag."
			},
			{
				id: "sv-gr-3",
				type: "multiple_choice",
				topic: "Question Words",
				prompt: "Which Swedish word asks \"Where?\"",
				options: [
					"Var",
					"Vem",
					"När",
					"Varför"
				],
				correctAnswer: "Var",
				explanation: "\"Var\" asks for static location.",
				audioSentence: "Var ligger stationen?"
			}
		]
	}
];

export const LANGUAGES: LanguageCourse[] = LANGUAGES_PART_1;

export function getLanguageByCode(code: string): LanguageCourse {
  const normalized = (code || '').trim().toLowerCase();
  return LANGUAGES.find((language) => language.code === normalized) || LANGUAGES[0];
	  }
