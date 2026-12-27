import { useState } from 'react';

const box = {
  flex: '1 1 0', minWidth: 0, maxWidth: '42px', height: '52px',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: '8px',
  color: 'var(--text)', fontSize: '20px', fontWeight: 700, fontFamily: "'JetBrains Mono', monospace",
};

// Six boxes for a code or PIN. One real field lies invisibly over them: phone keyboards, paste and autofill all work with it.
export default function CodeInput({ value, onChange, disabled, label = '6-digit code', secret = false, autoFocus = false }) {
  const [focused, setFocused] = useState(false);
  return (
    <div style={{ display: 'flex', gap: '6px', justifyContent: 'center', margin: '8px 0', width: '100%', position: 'relative' }}>
      {[0, 1, 2, 3, 4, 5].map(i => (
        <div
          key={i}
          aria-hidden="true"
          style={{ ...box, borderColor: value[i] || (focused && i === value.length) ? 'var(--accent)' : 'var(--border)' }}
        >{secret && value[i] ? '•' : value[i]}</div>
      ))}
      <input
        aria-label={label}
        type={secret ? 'password' : 'text'}
        value={value}
        onChange={e => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        inputMode="numeric"
        autoComplete={secret ? 'off' : 'one-time-code'}
        autoFocus={autoFocus}
        disabled={disabled}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, fontSize: 16, cursor: 'text' }}
      />
    </div>
  );
}
