import { useAuthState } from "../lib/hooks";
import { StatsPage } from "../features/stats/StatsPage";

/** Statistics route (a lazy chunk, so the charts stay out of the main bundle). */
export default function Stats() {
  const { user } = useAuthState();
  if (!user) return null;
  return <StatsPage key={user.id} user={user} />;
}
