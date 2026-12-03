import { AiTicketManager } from "@/components/ai/AiTicketManager";
import { requirePermission } from "@/lib/auth/permission";

export default async function AiTicketsPage() {
  await requirePermission("ai:ticket:list");

  return <AiTicketManager />;
}
