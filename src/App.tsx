import React from 'react';
import AppNavigator from './navigation/AppNavigator';
import { AuthProvider } from './context/AuthContext';
import { RegionProvider } from './context/RegionContext';
import { ThemeProvider } from './context/ThemeContext';
import AppErrorBoundary from './components/AppErrorBoundary';

export default function App() {
  return (
    <AppErrorBoundary>
      <ThemeProvider>
        <RegionProvider>
          <AuthProvider>
            <AppNavigator />
          </AuthProvider>
        </RegionProvider>
      </ThemeProvider>
    </AppErrorBoundary>
  );
}
