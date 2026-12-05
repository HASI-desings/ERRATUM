import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { editor } from '../editor';
import { IconLock } from './Icons';

/** A line of “type” being proofed: the loading indicator. */
function ProofLoader() {
  return (
    <svg className="proof-loader" viewBox="0 0 220 120" aria-hidden>
      <rect x="30" y="8" width="160" height="104" rx="3" fill="var(--sheet)" stroke="var(--rule)" />
      <line x1="48" y1="8" x2="48" y2="112" stroke="var(--red)" strokeOpacity=".35" />
      {[30, 46, 62, 78, 94].map((y, i) => (
        <motion.rect
          key={y}
          x="58"
          y={y}
          height="5"
          rx="2.5"
          fill="var(--graphite-2)"
          initial={{ width: 0 }}
          animate={{ width: [0, i === 2 ? 70 : 112 - i * 6, i === 2 ? 70 : 112 - i * 6] }}
          transition={{ duration: 2.4, times: [0, 0.35, 1], delay: i * 0.12, repeat: Infinity, repeatDelay: 0.2 }}
        />
      ))}
      <motion.line
        x1="56"
        y1="64.5"
        x2="132"
        y2="64.5"
        stroke="var(--red)"
        strokeWidth="2.2"
        strokeLinecap="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: [0, 0, 1, 1] }}
        transition={{ duration: 2.4, times: [0, 0.4, 0.6, 1], repeat: Infinity, repeatDelay: 0.32 }}
      />
      <motion.path
        d="M136 58 l5 -9 l5 9"
        stroke="var(--red)"
        strokeWidth="2"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 0, 1, 1, 0] }}
        transition={{ duration: 2.4, times: [0, 0.6, 0.68, 0.95, 1], repeat: Infinity, repeatDelay: 0.32 }}
      />
      <motion.text
        x="146"
        y="50"
        fontFamily="Newsreader, serif"
        fontStyle="italic"
        fontSize="13"
        fill="var(--red)"
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 0, 1, 1, 0] }}
        transition={{ duration: 2.4, times: [0, 0.66, 0.74, 0.95, 1], repeat: Infinity, repeatDelay: 0.32 }}
      >
        fixed
      </motion.text>
    </svg>
  );
}

export function LoadingStage({ name, step }: { name: string; step: string }) {
  return (
    <div className="center-stage" aria-busy="true">
      <div className="stage-card">
        <ProofLoader />
        <h2>Reading {name ? <em>{name}</em> : 'your PDF'}</h2>
        <p className="mono" style={{ fontSize: 13 }}>
          {step}…
        </p>
      </div>
    </div>
  );
}

export function ErrorStage({ title, detail, onRetry }: { title: string; detail: string; onRetry: () => void }) {
  return (
    <div className="center-stage" role="alert">
      <div className="stage-card">
        <svg width="120" height="96" viewBox="0 0 120 96" aria-hidden>
          <rect x="22" y="6" width="76" height="84" rx="3" fill="var(--sheet)" stroke="var(--rule-strong)" />
          <path d="M34 26h52M34 38h40M34 50h48M34 62h30" stroke="var(--graphite-2)" strokeWidth="4" strokeLinecap="round" />
          <path d="M28 70 92 20" stroke="var(--red)" strokeWidth="4" strokeLinecap="round" />
          <path d="M96 74c6-6 14-2 12 4s-10 4-8-2" stroke="var(--red)" strokeWidth="2.4" fill="none" strokeLinecap="round" />
        </svg>
        <h2>{title}</h2>
        <p>Nothing was uploaded and nothing changed on your device.</p>
        {detail && <div className="detail">{detail}</div>}
        <button className="btn btn-ink" onClick={onRetry} style={{ marginTop: 8 }}>
          Choose another file
        </button>
      </div>
    </div>
  );
}

export function PasswordStage({ name, incorrect, onCancel }: { name: string; incorrect: boolean; onCancel: () => void }) {
  const [pw, setPw] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    if (incorrect) input.current?.select();
  }, [incorrect]);
  return (
    <div className="center-stage">
      <motion.form
        className="stage-card"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (pw) void editor.submitPassword(pw);
        }}
      >
        <span style={{ width: 56, height: 56, borderRadius: 16, display: 'grid', placeItems: 'center', background: 'var(--ink)', color: 'var(--paper)' }}>
          <IconLock size={26} />
        </span>
        <h2>This PDF is locked</h2>
        <p>
          Enter the password for <em>{name}</em>. It is used here, on this device, and never sent anywhere.
        </p>
        <div className="pw-form">
          <div className={`field ${incorrect ? 'bad' : ''}`}>
            <input
              ref={input}
              type="password"
              autoComplete="current-password"
              aria-label="Password"
              aria-invalid={incorrect}
              placeholder="Password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              style={{ paddingLeft: 14 }}
            />
          </div>
          {incorrect && <p style={{ color: 'var(--red-ink)', fontSize: 14, margin: 0 }}>That password did not open it. Try again.</p>}
          <button className="btn btn-ink" type="submit" disabled={!pw}>
            Unlock
          </button>
          <button className="btn btn-quiet" type="button" onClick={onCancel}>
            Open a different file
          </button>
        </div>
      </motion.form>
    </div>
  );
}
