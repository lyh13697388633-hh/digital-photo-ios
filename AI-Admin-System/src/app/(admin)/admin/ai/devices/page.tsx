import { AiDeviceManager } from "@/components/ai/AiDeviceManager";
import { hasPermission, requirePermission } from "@/lib/auth/permission";

export default async function AiDevicesPage() {
  const user = await requirePermission("ai:device:list");

  return (
    <AiDeviceManager
      canGrant={hasPermission(user, "ai:device:grant")}
      canUpdate={hasPermission(user, "ai:device:update")}
      canImport={hasPermission(user, "ai:device:import")}
    />
  );
}
