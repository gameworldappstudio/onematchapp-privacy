import React from 'react';
import { Text, View, StyleSheet } from 'react-native';

type State = {
  hasError: boolean;
  message: string;
};

export default class AppErrorBoundary extends React.Component<React.PropsWithChildren, State> {
  state: State = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message ?? 'unknown_error',
    };
  }

  componentDidCatch(error: Error) {
    // 保留在 console，方便 Metro 顯示
    console.error('AppErrorBoundary caught error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.container}>
          <Text style={styles.title}>應用程式發生錯誤</Text>
          <Text style={styles.message}>{this.state.message}</Text>
          <Text style={styles.tip}>請在終端機查看紅字 log，或重啟 Expo。</Text>
        </View>
      );
    }
    return this.props.children;
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0f1115',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  title: {
    color: '#f87171',
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 12,
  },
  message: {
    color: '#f3f4f6',
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 8,
  },
  tip: {
    color: '#9ca3af',
    fontSize: 13,
    textAlign: 'center',
  },
});
