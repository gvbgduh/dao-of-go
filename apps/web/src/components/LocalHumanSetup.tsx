import { MatchSetup } from './Flow2TutorSetup';
import type { LocalHumanSetupProps } from './entryTypes';

export function LocalHumanSetup(settings: LocalHumanSetupProps) {
  return <MatchSetup mode="human_local" settings={settings}/>;
}
