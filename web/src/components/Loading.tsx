// The same little orbit while a page arrives and while it reads testnet.
export function Loading({ children }: { children: string }) {
  return <p className="reading" role="status"><span className="orbit-loader" aria-hidden="true" />{children}</p>
}
