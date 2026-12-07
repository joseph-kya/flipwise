/**
 * Settings, as one lazy chunk: the root list and every sub-page (#/settings/<area>), so moving
 * between them never shows a Suspense fallback.
 */
import type { ComponentProps, ReactNode } from 'react';
import { DataSettings } from '../anki/DataSettings';
import type { ImportedData } from '../anki/types';
import { useSubjects } from '../contentCatalog';
import type { AppearanceSettings as Settings, EffectiveMotion } from '../settings';
import { StudySettingsSection } from '../study/StudySettingsSection';
import { AccountSection } from '../sync/AccountSection';
import type { AccountController, AccountSnapshot } from '../sync/account';
import { Group, Row } from '../ui';
import { AboutSettings } from './AboutSettings';
import { AppearanceSettings } from './AppearanceSettings';
import { SettingsRoot } from './SettingsRoot';
import { SetupSettings } from './SetupSettings';
import { SettingsPage } from './settingsUi';

export const SETTINGS_AREAS = ['account', 'appearance', 'study', 'data', 'about', 'setup'] as const;
export type SettingsArea = (typeof SETTINGS_AREAS)[number];

const TITLES: Record<SettingsArea, string> = {
  account: 'Account',
  appearance: 'Appearance',
  study: 'Study',
  data: 'Data',
  about: 'About',
  setup: 'Setup',
};

export interface SettingsScreenProps {
  /** Sub-page, or undefined for the Settings home. */
  area?: string;
  settings: Settings;
  effectiveMotion: EffectiveMotion;
  osReducedMotion: boolean;
  onChange: (patch: Partial<Settings>) => void;
  data: ImportedData;
  backup?: ComponentProps<typeof DataSettings>['backup'];
  persistenceStatus?: ComponentProps<typeof DataSettings>['persistenceStatus'];
  showDemo: boolean;
  onShowDemo: (show: boolean) => void;
  demoReviewCount: number;
  onClearDemoHistory: () => void;
  account?: { controller: AccountController; snapshot: AccountSnapshot };
  unseenBySubject: ReadonlyMap<string, number>;
  today: Date;
  onOpenCourseOptions: (subjectId: string) => void;
  /** The user has real decks (not demo), e.g. synced from another device. */
  hasLibrary?: boolean;
}

function SubPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <SettingsPage
      title={title}
      backHref="#/settings"
      backLabel="Settings"
      className="settings-subpage"
    >
      {children}
    </SettingsPage>
  );
}

export function SettingsScreen(props: SettingsScreenProps) {
  const subjects = useSubjects();
  const area = SETTINGS_AREAS.find((a) => a === props.area);
  if (!area) return <SettingsRoot settings={props.settings} account={props.account?.snapshot} hasLibrary={props.hasLibrary} />;

  let content: ReactNode;
  switch (area) {
    case 'account':
      content =
        props.account && props.account.snapshot.phase !== 'unavailable' ? (
          <AccountSection account={props.account.controller} snapshot={props.account.snapshot} />
        ) : (
          <Group ariaLabel="Account">
            <Row title="Sign-in isn’t set up" subtitle="Everything stays on this device." />
          </Group>
        );
      break;
    case 'appearance':
      content = (
        <AppearanceSettings
          settings={props.settings}
          effectiveMotion={props.effectiveMotion}
          osReducedMotion={props.osReducedMotion}
          onChange={props.onChange}
        />
      );
      break;
    case 'study':
      content = (
        <StudySettingsSection
          settings={props.settings}
          subjects={subjects}
          unseenBySubject={props.unseenBySubject}
          today={props.today}
          onChangeSettings={props.onChange}
          onOpenCourse={props.onOpenCourseOptions}
        />
      );
      break;
    case 'data':
      content = (
        <DataSettings
          data={props.data}
          backup={props.backup}
          persistenceStatus={props.persistenceStatus}
          showDemo={props.showDemo}
          onShowDemo={props.onShowDemo}
          demoReviewCount={props.demoReviewCount}
          onClearDemoHistory={props.onClearDemoHistory}
        />
      );
      break;
    case 'about':
      content = <AboutSettings account={props.account} />;
      break;
    case 'setup':
      content = <SetupSettings settings={props.settings} account={props.account?.snapshot} hasLibrary={props.hasLibrary} />;
      break;
  }
  return <SubPage title={TITLES[area]}>{content}</SubPage>;
}
