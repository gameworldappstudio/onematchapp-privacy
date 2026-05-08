import AsyncStorage from '@react-native-async-storage/async-storage';

const LEGAL_CONSENT_KEY = 'one-match:legal-consent:version';
const LEGACY_LEGAL_CONSENT_KEY = 'one-match:legal-consent:v1';
export const CURRENT_LEGAL_VERSION = 2;

export const LegalConsentService = {
  async hasConsented(): Promise<boolean> {
    const value = await AsyncStorage.getItem(LEGAL_CONSENT_KEY);
    const version = Number(value);
    if (Number.isFinite(version) && version >= CURRENT_LEGAL_VERSION) {
      return true;
    }

    // migration: 舊版本只記錄 accepted 字串，視為 v1 同意。
    const legacyValue = await AsyncStorage.getItem(LEGACY_LEGAL_CONSENT_KEY);
    if (legacyValue === 'accepted' && CURRENT_LEGAL_VERSION <= 1) {
      await AsyncStorage.setItem(LEGAL_CONSENT_KEY, String(1));
      return true;
    }
    return false;
  },

  async accept(): Promise<void> {
    await AsyncStorage.setItem(LEGAL_CONSENT_KEY, String(CURRENT_LEGAL_VERSION));
  },
};

