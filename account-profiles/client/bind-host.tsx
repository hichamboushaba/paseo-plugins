import type { ComponentType } from "react";
import type { HostProps, PluginHost } from "./host.js";

/**
 * Returns a component that renders `Component` with the host. Call it once per host, when the plugin
 * registers, never inside a render, so Paseo keeps one component identity for each registration.
 */
export function bindHost<Props extends object>(
  Component: ComponentType<Props & HostProps>,
  host: PluginHost,
): ComponentType<Props> {
  return function HostBound(props: Props) {
    return <Component {...props} pluginHost={host} />;
  };
}
