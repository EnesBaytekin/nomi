import { HistoryPage } from "../features/history/HistoryPage";
import { useAuthState } from "../lib/hooks";

export default function History() {
  const { user } = useAuthState();
  if (!user) return null;
  return <HistoryPage key={user.id} user={user} />;
}
