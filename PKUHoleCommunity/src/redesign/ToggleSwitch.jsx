import React from 'react';

export function ToggleSwitch({ checked, onChange, label }) {
  return (
    <label className={`r-markdown-switch${checked ? ' is-on' : ''}`}>
      <input
        type="checkbox"
        checked={checked}
        aria-label={label}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="r-markdown-toggle" aria-hidden="true">
        <span className="r-markdown-knob" />
      </span>
      <span className="r-visually-hidden">{checked ? '已开启' : '已关闭'}</span>
    </label>
  );
}
