import { z } from "zod";

export const grantKindValues = ["FREE", "PAID"] as const;

export const grantSchema = z.object({
  kind: z.enum(grantKindValues, { message: "额度类型不正确" }),
  amount: z.coerce
    .number()
    .int("次数必须是整数")
    .refine((value) => value !== 0, "次数不能为 0")
    .refine((value) => Math.abs(value) <= 1000, "单次调整不能超过 1000"),
  reason: z.string().trim().min(1, "必须填写原因，方便日后对账").max(255),
});

export const devicePatchSchema = z.object({
  blocked: z.boolean().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  freeTotal: z.coerce
    .number()
    .int("免费额度必须是整数")
    .min(0, "免费额度不能为负")
    .max(100000)
    .nullable()
    .optional(),
});

export const deviceImportSchema = z.object({
  sns: z.array(z.string().trim()).min(1, "请至少粘贴一个序列号").max(5000, "单次最多导入 5000 个"),
  batchNo: z.string().trim().max(40).optional(),
});

export const ticketReplySchema = z.object({
  content: z.string().trim().min(1, "请输入回复内容").max(2000, "回复最多 2000 字"),
  grant: grantSchema.optional(),
});

export const ticketStatusSchema = z.object({
  status: z.enum(["OPEN", "REPLIED", "CLOSED"], { message: "状态不正确" }),
});
