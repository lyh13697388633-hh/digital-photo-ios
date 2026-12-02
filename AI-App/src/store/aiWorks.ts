import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { File, Paths } from "expo-file-system";

const K_WORKS = "ai.works";
const MAX_WORKS = 30;

export interface AiWork {
  id: string;
  createdAt: number;
  title: string;
  idea: string;
  prompt: string;
  style: string;
  mode: "t2i" | "i2i";
  /** Reported by the proxy: survives a later model swap on the server. */
  model: string;
  uri: string;
  refUri?: string;
}

let works: AiWork[] = [];
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function persist(): void {
  void AsyncStorage.setItem(K_WORKS, JSON.stringify(works));
}

export async function initAiWorks(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(K_WORKS);
    const stored = raw ? (JSON.parse(raw) as AiWork[]) : [];
    // result URLs expire after 24h, so only locally downloaded copies survive restarts
    works = stored.filter((w) => w.uri && new File(w.uri).exists);
  } catch {
    works = [];
  }
  emit();
}

export function useAiWorks(): AiWork[] {
  return useSyncExternalStore(subscribe, () => works);
}

export function getWork(id: string): AiWork | undefined {
  return works.find((w) => w.id === id);
}

export function removeWorks(ids: string[]): void {
  const drop = new Set(ids);
  const targets = works.filter((w) => drop.has(w.id));
  if (targets.length === 0) return;
  works = works.filter((w) => !drop.has(w.id));
  for (const target of targets) {
    try {
      new File(target.uri).delete();
    } catch {
      // file already gone
    }
  }
  persist();
  emit();
}

export async function addWork(
  imageUrl: string,
  meta: Omit<AiWork, "id" | "createdAt" | "uri">,
): Promise<AiWork> {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const downloaded = await File.downloadFileAsync(imageUrl, new File(Paths.document, `ai_${id}.png`));
  const work: AiWork = { ...meta, id, createdAt: Date.now(), uri: downloaded.uri };
  const dropped = works.slice(MAX_WORKS - 1);
  works = [work, ...works].slice(0, MAX_WORKS);
  for (const old of dropped) {
    try {
      new File(old.uri).delete();
    } catch {
      // file already gone
    }
  }
  persist();
  emit();
  return work;
}