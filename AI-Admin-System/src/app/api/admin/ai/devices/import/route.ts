import { NextResponse } from "next/server";
import { provisionSns } from "@/lib/ai/device";
import { handleApiError } from "@/lib/api";
import { requireApiPermission } from "@/lib/auth/api-auth";
import { deviceImportSchema } from "@/lib/validators/ai";

/** 出厂清单导入：只有导入过的 SN 才算「已出货」，激活数与之相减就是没开机的库存。 */
export async function POST(request: Request) {
  try {
    const user = await requireApiPermission("ai:device:import");
    const body = deviceImportSchema.parse(await request.json());
    const result = await provisionSns(body.sns, body.batchNo);
    console.info(`[ai] import by=${user.username} created=${result.created} updated=${result.updated}`);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error, "导入序列号失败");
  }
}
