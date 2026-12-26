// Shows `instead` when something inside cannot be drawn, so that the rest of the page goes on.
import { Component, type ReactNode } from "react";

export class Catch extends Component<{ children: ReactNode; instead: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render = () => (this.state.failed ? this.props.instead : this.props.children);
}
