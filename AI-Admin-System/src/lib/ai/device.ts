import { prisma } from "@/lib/prisma";
import { AiError } from "./types";

export interface DevicePatch {
  ip?: string | null;
  boardModel?: string | null;
  screenModel?: string | null;
  firmware?: string | null;
  appVersion?: string | null;
}

function isDuplicateKey(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002";
}

/**
 * Registration on sight: a frame that pairs, calls AI, or opens a ticket ends up in the
 * ledger even if the shipped list never heard of it, so a missed factory import cannot
 * lock a paying customer out. Writes are read-then-write because pairing is rare and
 * conditional updates would need raw SQL for every column.
 */
export async function ensureDevice(sn: string, patch: DevicePatch = {}): Promise<void> {
  const now = new Date();
  const { ip, ...facts } = patch;
  const existing = await prisma.aiDevice.findUnique({ where: { sn }, select: { id: true } });
  if (existing) {
    await prisma.aiDevice.update({
      where: { sn },
      data: { ...facts, lastSeenAt: now, lastIp: ip ?? undefined },
    });
    return;
  }
  try {
    await prisma.aiDevice.create({ data: { sn, ...facts, lastSeenAt: now, lastIp: ip ?? null } });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    await prisma.aiDevice.update({
      where: { sn },
      data: { ...facts, lastSeenAt: now, lastIp: ip ?? undefined },
    });
  }
}

export interface ActivationInput extends DevicePatch {
  sn: string;
  ip: string | null;
}

/**
 * Pairing is the event that proves a unit left the warehouse, so activation is stamped
 * here and nowhere else. Re-pairing the same frame must not move the original date:
 * the device count is a count of frames, not of pairings.
 */
export async function activateDevice(input: ActivationInput): Promise<{ firstActivation: boolean }> {
  const now = new Date();
  const existing = await prisma.aiDevice.findUnique({
    where: { sn: input.sn },
    select: { id: true, activatedAt: true },
  });
  if (existing) {
    await prisma.aiDevice.update({
      where: { sn: input.sn },
      data: {
        activatedAt: existing.activatedAt ?? now,
        lastSeenAt: now,
        lastIp: input.ip,
        boardModel: input.boardModel ?? undefined,
        screenModel: input.screenModel ?? undefined,
        firmware: input.firmware ?? undefined,
        appVersion: input.appVersion ?? undefined,
      },
    });
    return { firstActivation: existing.activatedAt === null };
  }
  try {
    await prisma.aiDevice.create({
      data: {
        sn: input.sn,
        activatedAt: now,
        lastSeenAt: now,
        lastIp: input.ip,
        boardModel: input.boardModel ?? null,
        screenModel: input.screenModel ?? null,
        firmware: input.firmware ?? null,
        appVersion: input.appVersion ?? null,
      },
    });
    return { firstActivation: true };
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    return activateDevice(input);
  }
}

/**
 * Batch import from the shipped list; re-importing a known serial only marks it known.
 * Every serial is validated before the first write so one typo in a five thousand line
 * paste cannot leave a half imported batch behind.
 */
export async function provisionSns(sns: string[], batchNo?: string): Promise<{ created: number; updated: number }> {
  const unique = new Set<string>();
  for (const raw of sns) {
    const sn = raw.trim().toUpperCase();
    if (!/^[A-Z0-9]{8,64}$/.test(sn)) {
      throw new AiError("InvalidRequest", `malformed serial: ${raw.trim().slice(0, 24)}`, 400);
    }
    unique.add(sn);
  }

  let created = 0;
  let updated = 0;
  for (const sn of unique) {
    const existing = await prisma.aiDevice.findUnique({ where: { sn }, select: { id: true } });
    if (existing) {
      await prisma.aiDevice.update({ where: { sn }, data: { provisioned: true, batchNo: batchNo ?? undefined } });
      updated += 1;
    } else {
      await prisma.aiDevice.create({ data: { sn, provisioned: true, batchNo: batchNo ?? null } });
      created += 1;
    }
  }
  return { created, updated };
}
