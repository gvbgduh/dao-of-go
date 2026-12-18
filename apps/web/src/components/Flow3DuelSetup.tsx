import { useState } from 'react';
import { rollProceduralCultivator, type ProceduralPersona } from '@dao-of-go/shared';
import { MatchSetup } from './Flow2TutorSetup';
import type { Flow3DuelSetupProps } from './entryTypes';

export function Flow3DuelSetup(settings: Flow3DuelSetupProps) {
  const [rival, setRival] = useState<ProceduralPersona | null>(null);
  const classic = settings.themeMode === 'classic';
  const roll = () => setRival(rollProceduralCultivator());
  const opponentControls = <>
    <div className="flex flex-wrap gap-2">
      <button type="button" aria-pressed={!rival} onClick={() => setRival(null)}>Curated Opponent</button>
      <button type="button" aria-pressed={!!rival} onClick={roll}>
        {classic ? 'Roll Fresh Rival' : 'Roll Fresh Cultivator'}
      </button>
    </div>
    {rival && <article className="glass-card persona" aria-live="polite">
      <small>{classic ? 'Procedural Rival' : 'Procedural Cultivator'} · {rival.humanSLProfile.replace('rank_', '')} · {rival.playstyleBias}</small>
      <h3>{classic ? rival.classicCounterpartName : rival.name}</h3>
      {classic ? <p>{rival.classicCounterpartBio}</p> : <>
        <p>{rival.realm} · {rival.sect}</p>
        <p>{rival.quirk}</p>
      </>}
      <button type="button" className="mt-3" onClick={roll}>Reroll</button>
    </article>}
  </>;
  return <MatchSetup mode="duel" settings={settings} proceduralPersona={rival} opponentControls={opponentControls}/>;
}
