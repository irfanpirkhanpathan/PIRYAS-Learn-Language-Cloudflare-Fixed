
import type { AvatarFrame, BadgeDefinition } from '../types/piryas';

export const AD_WATCH_DIAMOND_REWARD = 5;
export const HEART_REFILL_DIAMOND_COST = 10;
export const SUBSCRIPTION_DIAMOND_BONUS = 1000;

export const SUBSCRIPTION_PLANS = [
	{
		id: "hints_20",
		name: "20 Guided Hints Pack",
		cents: 5e4,
		priceDisplay: "₹500",
		intervalLabel: "One-time · +1,000 Diamonds",
		badge: "Starter Boost",
		features: [
			"20 smart guided-path hints",
			"+1,000 Diamonds bonus on unlock",
			"Instant receipt & offline sync"
		],
		durationDays: null,
		active: true
	},
	{
		id: "ad_free",
		name: "Ad-Free Learner Pass",
		cents: 2e4,
		priceDisplay: "₹200",
		intervalLabel: "Per month · +1,000 Diamonds",
		badge: "Clean Focus",
		features: [
			"Zero reward-gate ads on Mystery Boxes",
			"+1,000 Diamonds bonus on unlock",
			"Priority offline pack sync"
		],
		durationDays: 30,
		active: true
	},
	{
		id: "monthly",
		name: "PIRYAS Plus Monthly",
		cents: 1e5,
		priceDisplay: "₹1,000",
		intervalLabel: "Per month · Unlimited AI & Hints",
		badge: "Most Popular",
		features: [
			"Unlimited guided hints & hearts shield",
			"AI Communication Coach & 3D Photo Lab",
			"Ad-free experience + 1,000 Diamonds bonus"
		],
		durationDays: 30,
		active: true
	},
	{
		id: "annual",
		name: "PIRYAS Plus Annual",
		cents: 6e5,
		priceDisplay: "₹6,000",
		intervalLabel: "Per year · Save 50%",
		badge: "Best Value",
		features: [
			"Full 365-day PIRYAS Plus access",
			"AI Coach + all 15 languages unlocked offline",
			"1,000 Diamonds bonus + Obsidian Frame"
		],
		durationDays: 365,
		active: true
	},
	{
		id: "lifetime",
		name: "PIRYAS Founder Lifetime",
		cents: 2e6,
		priceDisplay: "₹20,000",
		intervalLabel: "One-time forever · VIP",
		badge: "Lifetime",
		features: [
			"Permanent unlimited hints, AI Coach & ad-free",
			"Founder Obsidian Crown frame + VIP badge",
			"1,000 Diamonds bonus & all future packs"
		],
		durationDays: null,
		active: true
	}
] ;

export const AVATAR_FRAMES: AvatarFrame[] = [
	{
		id: "slate",
		name: "Scholar Slate",
		description: "Clean everyday learner ring awarded from day one.",
		unlockRequirement: "Starter frame",
		ringClass: "ring-2 ring-slate-400",
		accentHex: "#64748b"
	},
	{
		id: "amber_flame",
		name: "Amber Streak Flame",
		description: "Warm bronze-amber halo forged by daily consistency.",
		unlockRequirement: "Reach a 3-day study streak",
		ringClass: "ring-4 ring-amber-500",
		accentHex: "#f59e0b",
		minStreak: 3
	},
	{
		id: "sapphire_wave",
		name: "Sapphire Polyglot",
		description: "Deep cobalt crest for dedicated multi-path explorers.",
		unlockRequirement: "Earn 500 total XP",
		ringClass: "ring-4 ring-sky-500",
		accentHex: "#0ea5e9",
		minXp: 500
	},
	{
		id: "emerald_laurel",
		name: "Emerald Mastery Laurel",
		description: "Vibrant botanical ring for unstoppable momentum.",
		unlockRequirement: "Reach a 7-day streak or 1,500 XP",
		ringClass: "ring-4 ring-emerald-500",
		accentHex: "#10b981",
		minStreak: 7,
		minXp: 1500
	},
	{
		id: "obsidian_crown",
		name: "Obsidian Plus Crown",
		description: "Gilded obsidian frame reserved for PIRYAS Plus patrons.",
		unlockRequirement: "Active PIRYAS Plus subscription",
		ringClass: "ring-4 ring-indigo-500",
		accentHex: "#6366f1",
		plusOnly: true
	}
];

export const BADGE_DEFINITIONS: BadgeDefinition[] = [
	{
		id: "first_word",
		title: "First Word Mastered",
		description: "Master your very first flashcard or mystery box.",
		category: "Study",
		targetValue: 1
	},
	{
		id: "grammar_architect",
		title: "Grammar Architect",
		description: "Complete 5 grammar or guided path checkpoints.",
		category: "Study",
		targetValue: 5
	},
	{
		id: "daily_goal_hit",
		title: "Daily Target",
		description: "Meet or exceed your daily XP goal in a session.",
		category: "Streak",
		targetValue: 50
	},
	{
		id: "streak_three",
		title: "3-Day Spark",
		description: "Maintain an active study streak for 3 days.",
		category: "Streak",
		targetValue: 3
	},
	{
		id: "streak_seven",
		title: "7-Day Habit",
		description: "Sustain a full week of daily language study.",
		category: "Streak",
		targetValue: 7
	},
	{
		id: "polyglot_trio",
		title: "Polyglot Trio",
		description: "Record progress across at least 3 different languages.",
		category: "Study",
		targetValue: 3
	},
	{
		id: "xp_500",
		title: "500 XP Scholar",
		description: "Accumulate 500 lifetime XP across courses.",
		category: "Study",
		targetValue: 500
	},
	{
		id: "offline_explorer",
		title: "Offline Explorer",
		description: "Download a language pack for offline study.",
		category: "Offline",
		targetValue: 1
	},
	{
		id: "social_duelist",
		title: "Tournament & Arena Ready",
		description: "Participate in a challenge duel or tournament round.",
		category: "Social",
		targetValue: 1
	},
	{
		id: "plus_patron",
		title: "PIRYAS Plus Patron",
		description: "Unlock an active PIRYAS Plus plan.",
		category: "Plus",
		targetValue: 1
	}
];

export function formatCurrencyAmount(cents: number, currency = 'INR'): string {
  const major = (Number.isFinite(cents) ? cents : 0) / 100;
  const norm = (currency || 'INR').toUpperCase();
  try {
    return new Intl.NumberFormat(norm === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency', currency: norm,
      maximumFractionDigits: major % 1 === 0 ? 0 : 2,
    }).format(major);
  } catch {
    return `${norm} ${major.toFixed(major % 1 === 0 ? 0 : 2)}`;
  }
}

export function computeLeague(weeklyXp) {
	if (weeklyXp >= 1500) return "Obsidian";
	if (weeklyXp >= 800) return "Sapphire";
	if (weeklyXp >= 400) return "Gold";
	if (weeklyXp >= 150) return "Silver";
	return "Bronze";
}

export function getLeaderboardDiamondReward(rank: number): number {
	if (rank === 1) return 100;
	if (rank === 2) return 50;
	if (rank === 3) return 25;
	if (rank >= 4 && rank <= 6) return 15;
	if (rank >= 7 && rank <= 10) return 10;
	return 0;
}
