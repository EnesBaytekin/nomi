import { useAuthState } from "../lib/hooks";
import { StatsPage } from "../features/stats/StatsPage";

/** Statistics route. Recharts is only imported below this lazy chunk, so it stays out of the main bundle. */
export default function Stats() {
  const { user } = useAuthState();
  if (!user) return null;
  return <StatsPage key={user.id} user={user} />;
}
