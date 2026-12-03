import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw, Settings } from 'lucide-react';
import { isChunkLoadError } from '../core/lazyWithRetry';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: string;
  resetKey?: string | number;
  onReset?: () => void;
  onNavigateSettings?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      error,
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    const scopeLabel = this.props.scope ? `[${this.props.scope}]` : '[App]';
    console.error(`ErrorBoundary ${scopeLabel} caught render error:`, error, errorInfo);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (
      this.state.hasError &&
      this.props.resetKey !== undefined &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.setState({ hasError: false, error: null });
    }
  }

  private handleReset = (): void => {
    if (isChunkLoadError(this.state.error)) {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, error: null });
    this.props.onReset?.();
  };

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleNavigateSettings = (): void => {
    this.setState({ hasError: false, error: null });
    this.props.onNavigateSettings?.();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const scopeLabel = this.props.scope ? `「${this.props.scope}」` : '当前视图';
    const message = this.state.error?.message || '未知渲染错误';
    const chunkError = isChunkLoadError(this.state.error);

    return (
      <div className="w-full max-w-lg mx-auto my-8 px-4">
        <div
          role="alert"
          className="surface-card rounded-2xl p-6 space-y-4 text-slate-900 dark:text-slate-100"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-1">
              <h2 className="text-base font-semibold tracking-tight">
                {scopeLabel}遇到渲染异常
              </h2>
              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                本地学习数据与同步记录均安全保留。你可以尝试重新加载该视图，或刷新页面恢复。
              </p>
            </div>
          </div>

          <div className="surface-subtle rounded-xl px-3.5 py-2.5 font-mono text-xs text-rose-700 dark:text-rose-300 break-words">
            {message}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="touch-btn inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              {chunkError ? '刷新加载新版视图' : '重新加载视图'}
            </button>

            <button
              type="button"
              onClick={this.handleReload}
              className="touch-btn surface-subtle inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-500 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              刷新应用
            </button>

            {this.props.onNavigateSettings && (
              <button
                type="button"
                onClick={this.handleNavigateSettings}
                className="touch-btn surface-subtle inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-500 transition-colors cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5" aria-hidden="true" />
                前往同步与备份
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
