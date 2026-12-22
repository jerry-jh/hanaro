"use client";

import Link from "next/link";
import type { DemoState } from "@/domain/model";
import { scenes } from "@/domain/scenarios";
import { activeScene, sceneAction } from "@/domain/journey";

export function SceneJourney({ state, scene, onSelect }: {
  state: DemoState;
  scene: number;
  onSelect: (scene: number) => void;
}) {
  const current = activeScene(state);
  const selected = scenes[scene];
  const action = sceneAction(state, scene);
  return (
    <section className="panel scene-journey" aria-label="전체 시연 진행">
      <div className="section-title">
        <h2>장면 0~6 전체 시연</h2>
        <span>현재 진행 · 장면 {current}</span>
      </div>
      <nav className="journey-scenes" aria-label="전체 장면 이동">
        {scenes.map((item) => (
          <button type="button" key={item.id}
            aria-label={`장면 ${item.id} ${item.title}`}
            aria-current={scene === item.id ? "step" : undefined}
            onClick={() => onSelect(item.id)}>
            <b>{String(item.id).padStart(2, "0")}</b>
            <span>{item.title}</span>
          </button>
        ))}
      </nav>
      <div className="journey-detail">
        <h3>장면 {scene} · {selected.title}</h3>
        <p>{selected.description}</p>
        <ul>{selected.facts.map((fact) => <li key={fact}>{fact}</li>)}</ul>
      </div>
      <div className="journey-actions">
        <Link className="button" href={action.href}>{action.label} →</Link>
        {scene !== current && <button type="button" className="button secondary" onClick={() => onSelect(current)}>현재 진행으로</button>}
      </div>
    </section>
  );
}
