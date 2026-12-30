import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    let message = error.message || 'An unexpected error occurred.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; path?: string };
      if (parsed && parsed.error) {
        message = parsed.error.includes('Quota exceeded')
          ? 'Daily database quota exceeded. Quota resets at midnight Pacific time.'
          : parsed.error.includes('Missing or insufficient permissions')
          ? `Access denied${parsed.path ? ` for ${parsed.path}` : ''}. Please sign in with a verified Google account.`
          : parsed.error;
      }
    } catch {
      // keep raw message
    }
    return { hasError: true, message };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Uncaught application error:', error, info);
  }

  private handleReload = () => {
    this.setState({ hasError: false, message: '' });
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] px-6 py-16 text-[#111827] dark:bg-[#0D1117] dark:text-[#F3F5F8]">
          <div className="w-full max-w-md border border-[#E2E6EC] bg-white p-8 dark:border-[#263040] dark:bg-[#151B24]">
            <div className="mb-4 flex h-10 w-10 items-center justify-center bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h1 className="font-display text-lg font-semibold tracking-tight">
              Something went wrong
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[#525C6B] dark:text-[#9AA5B4]">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="mt-6 inline-flex items-center gap-2 bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#1E40AF]"
            >
              <RotateCw className="h-4 w-4" />
              Reload workspace
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
