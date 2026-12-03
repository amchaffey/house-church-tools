import { type AnchorHTMLAttributes, type ComponentType, type ReactNode, createContext, forwardRef, useContext } from 'react';

export type UiLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string };

const DefaultLink = forwardRef<HTMLAnchorElement, UiLinkProps>(function DefaultLink({ to, ...rest }, ref) {
  return <a ref={ref} href={to} {...rest} />;
});

interface UiContextValue {
  /** Router link. The web app injects TanStack Router's Link so navigation is client-side. */
  Link: ComponentType<UiLinkProps>;
  /** Current pathname, used to mark the active sidebar item. */
  currentPath: string;
}

const UiContext = createContext<UiContextValue>({ Link: DefaultLink, currentPath: '' });

export function UiProvider(props: { Link?: ComponentType<UiLinkProps>; currentPath: string; children: ReactNode }) {
  return (
    <UiContext.Provider value={{ Link: props.Link ?? DefaultLink, currentPath: props.currentPath }}>
      {props.children}
    </UiContext.Provider>
  );
}

export const useUi = () => useContext(UiContext);
/** A router-aware link that works in any @hct/ui component and in modules: `<UiLink to="/prayer/x">`. */
export function UiLink(props: UiLinkProps) {
  const { Link } = useUi();
  return <Link {...props} />;
}
