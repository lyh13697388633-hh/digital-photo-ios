import { z } from "zod";

export const loginSchema = z.object({
  username: z.string().trim().min(1, "请输入用户名"),
  password: z.string().min(1, "请输入密码"),
  captchaId: z.string().optional().default(""),
  captchaOffsetX: z.coerce.number().optional().default(0),
});
