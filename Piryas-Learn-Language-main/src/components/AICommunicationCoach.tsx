import React from 'react';
import type { LanguageProgressData, PrivacySettings, UserProfile } from '../types/piryas';
import { PiryasAICoach } from './PiryasAICoach';

interface AICommunicationCoachProps {
  knownLanguageCode: string;
  targetLanguageCode: string;
  isPlusActive: boolean;
  forcedOffline: boolean;
  profile?: UserProfile;
  progressMap?: Record<string, LanguageProgressData>;
  privacySettings?: PrivacySettings;
  onSwapLanguages: () => void;
  onOpenPlusModal: () => void;
  onEarnCoachXp?: (langCode: string, xp: number) => void;
  onOpenSecurityPrivacy?: () => void;
}

export const AICommunicationCoach: React.FC<AICommunicationCoachProps> = (props) => {
  return <PiryasAICoach {...props} />;
};
