import AsyncStorage from "@react-native-async-storage/async-storage";

const K_LANGUAGE = "frame.language";

export async function loadLanguage(): Promise<string | null> {
  return AsyncStorage.getItem(K_LANGUAGE);
}

export async function saveLanguage(code: string): Promise<void> {
  await AsyncStorage.setItem(K_LANGUAGE, code);
}
