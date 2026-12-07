import { MatchSetup } from './Flow2TutorSetup';
import type { Flow3DuelSetupProps } from './entryTypes';

export function Flow3DuelSetup(settings: Flow3DuelSetupProps) {
  return <MatchSetup duel settings={settings}/>;
}
