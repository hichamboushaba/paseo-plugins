import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, type PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { Component, type ComponentType, type ErrorInfo, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import {
  reportClientErrorRpc,
  type ReportClientErrorInput,
} from "../shared/error-report.js";
import { buildClientErrorReport } from "./error-report.js";
import { getFontSizes } from "./metrics.js";

type ReportStatus = "sending" | "logged" | "rate_limited" | "failed";

interface BoundaryProps {
  surface: string;
  theme: PluginTheme;
  compact: boolean;
  onReportError: (input: ReportClientErrorInput) => Promise<{ logged: boolean }>;
  children: ReactNode;
}

interface BoundaryState {
  error: ReportClientErrorInput | null;
  reportStatus: ReportStatus;
}

class SidebarErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  private mounted = false;

  override state: BoundaryState = {
    error: null,
    reportStatus: "sending",
  };

  override componentDidMount(): void {
    this.mounted = true;
  }

  override componentWillUnmount(): void {
    this.mounted = false;
  }

  static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
    return {
      error: buildClientErrorReport({
        surface: "threadline",
        error,
        platform: Platform.OS,
        osVersion: Platform.Version,
        compact: false,
      }),
      reportStatus: "sending",
    };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    const report = buildClientErrorReport({
      surface: this.props.surface,
      error,
      componentStack: info.componentStack ?? null,
      platform: Platform.OS,
      osVersion: Platform.Version,
      compact: this.props.compact,
    });
    this.setState({ error: report, reportStatus: "sending" });
    this.props
      .onReportError(report)
      .then((result) => {
        if (!this.mounted) return;
        this.setState({ reportStatus: result.logged ? "logged" : "rate_limited" });
      })
      .catch(() => {
        if (!this.mounted) return;
        this.setState({ reportStatus: "failed" });
      });
  }

  private handleRetry = (): void => {
    this.setState({ error: null, reportStatus: "sending" });
  };

  override render(): ReactNode {
    const { error, reportStatus } = this.state;
    if (!error) return this.props.children;

    const { theme, compact } = this.props;
    const fontSizes = getFontSizes(theme);
    const statusText =
      reportStatus === "logged"
        ? "Crash details sent to plugin logs."
        : reportStatus === "rate_limited"
          ? "Too many reports recently; skipped sending."
          : reportStatus === "failed"
            ? "Could not reach plugin logs on the host."
            : "Sending crash details to plugin logs…";
    const stackPreview = error.stack || error.componentStack;

    return (
      <View
        style={[
          styles.container,
          {
            backgroundColor: theme.colors.surface0,
            padding: compact ? 16 : 12,
          },
        ]}
      >
        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
              padding: compact ? 14 : 12,
            },
          ]}
        >
          <View style={styles.headerRow}>
            <Icon name="TriangleAlert" size={compact ? 18 : 16} color={theme.colors.statusDanger} />
            <Text
              style={[
                styles.title,
                { color: theme.colors.foreground, fontSize: fontSizes.base },
              ]}
            >
              Threadline crashed
            </Text>
          </View>
          <Text
            style={[
              styles.message,
              { color: theme.colors.statusDanger, fontSize: fontSizes.sm },
            ]}
          >
            {`${error.name}: ${error.message}`}
          </Text>
          <Text
            style={[
              styles.status,
              { color: theme.colors.foregroundMuted, fontSize: fontSizes.xs },
            ]}
          >
            {statusText}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Try loading Threadline again"
            onPress={this.handleRetry}
            style={[
              styles.retryButton,
              {
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface0,
                paddingVertical: compact ? 10 : 7,
              },
            ]}
          >
            <Text
              style={[
                styles.retryLabel,
                { color: theme.colors.foreground, fontSize: fontSizes.sm },
              ]}
            >
              Try again
            </Text>
          </Pressable>
          {stackPreview ? (
            <ScrollView
              style={[
                styles.stackScroll,
                {
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface0,
                },
              ]}
            >
              <Text
                selectable
                style={[
                  styles.stackText,
                  {
                    color: theme.colors.foregroundMuted,
                    fontSize: theme.fontSize?.code ?? Math.max(10, fontSizes.xs - 1),
                  },
                ]}
              >
                {stackPreview}
              </Text>
            </ScrollView>
          ) : null}
        </View>
      </View>
    );
  }
}

export function withSidebarErrorBoundary(
  surface: string,
  Wrapped: ComponentType<PluginSidebarViewProps>,
): ComponentType<PluginSidebarViewProps> {
  return function GuardedSidebarView(props: PluginSidebarViewProps) {
    const reportError = useRpc(reportClientErrorRpc);
    return (
      <SidebarErrorBoundary
        surface={surface}
        theme={props.theme}
        compact={props.layout.compact}
        onReportError={reportError}
      >
        <Wrapped {...props} />
      </SidebarErrorBoundary>
    );
  };
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
  },
  card: {
    borderWidth: 1,
    borderRadius: 10,
    gap: 10,
    maxHeight: "90%",
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  title: {
    fontWeight: "600",
    flexShrink: 1,
  },
  message: {
    fontWeight: "500",
  },
  status: {},
  retryButton: {
    borderWidth: 1,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  retryLabel: {
    fontWeight: "500",
  },
  stackScroll: {
    maxHeight: 180,
    borderWidth: 1,
    borderRadius: 6,
    padding: 8,
  },
  stackText: {
    fontFamily: Platform.OS === "ios" ? "Menlo" : Platform.OS === "android" ? "monospace" : "monospace",
  },
});
