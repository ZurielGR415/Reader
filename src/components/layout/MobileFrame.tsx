import React from 'react';

interface MobileFrameProps {
  children: React.ReactNode;
}

export const MobileFrame: React.FC<MobileFrameProps> = ({ children }) => {
  return (
    <div
      style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
      className="w-full min-w-0 min-h-screen flex flex-col justify-start overflow-x-clip transition-colors duration-200"
    >
      <div
        style={{ backgroundColor: 'var(--bg-primary)' }}
        className="w-full min-w-0 max-w-3xl mx-auto min-h-screen flex flex-col relative overflow-x-clip transition-colors duration-200"
      >
        {children}
      </div>
    </div>
  );
};
