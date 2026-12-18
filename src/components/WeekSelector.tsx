import { getWeekOptions } from '../utils/schedule';

interface WeekSelectorProps {
  value: string;
  onChange: (weekStart: string) => void;
  pastWeeks?: number;
  futureWeeks?: number;
  label?: string;
}

export function WeekSelector({
  value,
  onChange,
  pastWeeks = 2,
  futureWeeks = 10,
  label = 'Select week (Monday–Sunday)',
}: WeekSelectorProps) {
  const options = getWeekOptions(pastWeeks, futureWeeks);

  return (
    <div>
      {label && <label className="label-text">{label}</label>}
      <select
        className="input-field font-medium"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
      >
        {options.map((opt) => (
          <option key={opt.weekStart} value={opt.weekStart}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}
