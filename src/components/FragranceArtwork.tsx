import { useState } from 'react';

interface FragranceArtworkProps {
  name: string;
  category: string;
  image?: string;
  className?: string;
}

function getToneByCategory(category: string): {
  bg: string;
  glass: string;
  accent: string;
} {
  const lower = category.toLowerCase();
  if (lower.includes('amber') || lower.includes('oud') || lower.includes('oriental')) {
    return {
      bg: 'from-[#f4ebe1] to-[#e7d8c7]',
      glass: '#b58a55',
      accent: '#713b45',
    };
  }
  if (lower.includes('citrus') || lower.includes('fresh')) {
    return {
      bg: 'from-[#f6f3ea] to-[#e9e4d3]',
      glass: '#96a183',
      accent: '#3e5445',
    };
  }
  if (lower.includes('woody') || lower.includes('noir')) {
    return {
      bg: 'from-[#eae4de] to-[#d9d0c7]',
      glass: '#4c3f3d',
      accent: '#211b1b',
    };
  }
  return {
    bg: 'from-[#f6eeec] to-[#eadad6]',
    glass: '#b88c8c',
    accent: '#713b45',
  };
}

export function FragranceArtwork({
  name,
  category,
  image,
  className = '',
}: FragranceArtworkProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const hasImage = Boolean(image && image.trim().length > 0 && !imgFailed);
  const tone = getToneByCategory(category);

  if (hasImage) {
    return (
      <img
        src={image}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03] ${className}`}
      />
    );
  }

  return (
    <div
      className={`w-full h-full bg-gradient-to-br ${tone.bg} flex flex-col items-center justify-center p-6 select-none relative overflow-hidden ${className}`}
      aria-label={`${name} — ${category}`}
    >
      <svg
        viewBox="0 0 120 140"
        className="w-24 h-28 drop-shadow-sm"
        aria-hidden="true"
      >
        <rect x="44" y="14" width="32" height="18" rx="2" fill={tone.accent} />
        <rect x="49" y="32" width="22" height="10" fill="#b58a55" />
        <rect
          x="26"
          y="42"
          width="68"
          height="84"
          rx="4"
          fill="#fffdfa"
          stroke={tone.glass}
          strokeWidth="1.5"
        />
        <rect
          x="32"
          y="50"
          width="56"
          height="68"
          rx="2"
          fill={tone.glass}
          fillOpacity="0.18"
        />
        <rect
          x="37"
          y="64"
          width="46"
          height="38"
          fill="#fffdfa"
          stroke="#e6dbce"
          strokeWidth="1"
        />
        <line
          x1="44"
          y1="78"
          x2="76"
          y2="78"
          stroke={tone.accent}
          strokeWidth="1.2"
        />
        <line
          x1="48"
          y1="88"
          x2="72"
          y2="88"
          stroke="#827878"
          strokeWidth="1"
        />
      </svg>
      <span className="mt-3 font-serif text-base tracking-wide text-[#211b1b] text-center truncate max-w-full">
        {name}
      </span>
      <span className="text-[11px] text-[#746962] tracking-wider uppercase mt-0.5 truncate max-w-full">
        {category.split('·')[0]?.trim() || 'Eau de Parfum'}
      </span>
    </div>
  );
}
