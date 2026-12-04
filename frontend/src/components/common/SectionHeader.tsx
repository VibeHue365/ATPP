import React from 'react';

export interface SectionHeaderProps {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export const SectionHeader: React.FC<SectionHeaderProps> = ({
  eyebrow,
  title,
  description,
  action,
  className = '',
}) => {
  return (
    <div className={`flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8 ${className}`}>
      <div className="flex flex-col gap-1.5">
        {eyebrow && (
          <span 
            className="text-xs font-bold uppercase tracking-wider inline-block"
            style={{ color: 'var(--landing-primary, #8E1B2E)' }}
          >
            {eyebrow}
          </span>
        )}
        <h2
          className="text-2xl md:text-[32px] font-bold leading-tight tracking-[-0.015em]"
          style={{
            color: 'var(--landing-text-primary, #231F20)',
            fontFamily: 'var(--font-display)',
          }}
        >
          {title}
        </h2>
        {description && (
          <p 
            className="text-sm max-w-2xl"
            style={{ color: 'var(--landing-text-secondary, #6F6264)' }}
          >
            {description}
          </p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
};
