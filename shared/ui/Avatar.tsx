import type { AccountInfo } from '../ipc';
import { AppIcon } from './AppIcon';

/** The user's picture, or their initial on a tile when they have none. */
export function Avatar({ account, size }: { account: AccountInfo | null; size: number }) {
  if (account?.picture) {
    return <img src={account.picture} alt="" className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />;
  }
  return (
    <span className="shrink-0 overflow-hidden rounded-full" style={{ width: size, height: size }}>
      <AppIcon src={null} name={account?.realName || account?.username || '?'} size={size} />
    </span>
  );
}
