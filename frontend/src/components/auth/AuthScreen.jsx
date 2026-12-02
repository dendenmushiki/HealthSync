import React from 'react';
import ThemeToggle from '../common/ThemeToggle';
import './AuthScreen.css';

export default function AuthScreen({ children, size = 'password', className = '', showThemeToggle = true }) {
  return (
    <main className={`auth-screen auth-screen-${size} ${className}`}>
      {showThemeToggle && <ThemeToggle className="theme-toggle--standalone" />}
      {children}
    </main>
  );
}
