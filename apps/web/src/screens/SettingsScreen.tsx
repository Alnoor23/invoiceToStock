import { useSettings, type Authenticated } from '../api';
import { AccountSection } from './settings/AccountSection';
import { AiFaq } from './settings/AiFaq';
import { AiSection } from './settings/AiSection';
import { AppearanceSection } from './settings/AppearanceSection';
import { DataSection } from './settings/DataSection';
import { PhoneSection } from './settings/PhoneSection';
import { ShopSection } from './settings/ShopSection';

export function SettingsScreen({ session }: { session: Authenticated }) {
  const settings = useSettings();
  const isDemo = session.user.role === 'demo';

  return (
    <section aria-labelledby="settings-title">
      <div className="page-head">
        <h1 id="settings-title" tabIndex={-1}>Settings</h1>
      </div>

      {settings.isPending && <p role="status" className="empty">Loading your settings…</p>}

      {settings.isError && (
        <div className="empty">
          <p role="alert">{settings.error.message}</p>
          <button type="button" className="button" onClick={() => void settings.refetch()}>Try again</button>
        </div>
      )}

      {settings.data && (
        <div className="settings">
          <ShopSection settings={settings.data} />
          <AiSection settings={settings.data} />
          <AiFaq />
          <AppearanceSection appearance={session.workspace.appearance} />
          {!isDemo && <PhoneSection connection={settings.data.connection} />}
          <DataSection />
          <AccountSection session={session} />
        </div>
      )}
    </section>
  );
}
