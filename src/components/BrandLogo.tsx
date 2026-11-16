import React from 'react';
import { useApp } from '../context/AppContext';

interface BrandLogoProps {
  height?: number;
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ height = 34, className }) => {
  const { theme } = useApp();

  const src =
    theme === 'light'
      ? '/assets/finanflow-logo-light.png'
      : '/assets/finanflow-logo-dark.png';

  return (
    <img
      src={src}
      alt="FinanFlow"
      className={className}
      style={{
        height,
        width: 'auto',
        maxWidth: '100%',
        display: 'block',
        objectFit: 'contain',
        userSelect: 'none',
      }}
      draggable={false}
    />
  );
};
