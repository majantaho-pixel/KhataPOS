import React, { useRef, useState } from 'react';
import {
  TrendingUp,
  History,
  Cloud,
  MessageCircle,
  MessageSquare,
  SlidersHorizontal,
  ShieldCheck,
  ChevronRight,
  ArrowLeft,
  RefreshCw,
  Download,
  Upload,
  Store,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Trash2,
  Globe,
  Link2,
  Calculator,
  Smartphone,
  LogOut,
  KeyRound,
  HardDriveDownload,
  UserCheck,
  Laptop,
} from 'lucide-react';
import {
  AppDensity,
  AppLanguage,
  Bill,
  Customer,
  KiranaAppState,
  OwnerAccountProfile,
  OwnerDeviceInfo,
  Product,
  SecuritySettings,
  SettingsSubScreen,
  SharingPreference,
} from '../types';
import { formatDate, validateBackupData } from '../data/defaultData';
import { isValidCloudServerUrl } from '../utils/cloudSync';
import { DEFAULT_SHARE_TEMPLATE } from '../utils/ledgerAccounting';
import { PWAInstallButton } from './PWAInstallButton';
import { DeleteWarningModal } from './DeleteWarningModal';
import { ProfitAnalysisView } from './ProfitAnalysisView';
import { BusinessHistoryView } from './BusinessHistoryView';
import { SecuritySettingsView } from './SecuritySettingsView';

interface SettingsViewProps {
  subScreen: SettingsSubScreen;
  onSubScreenChange: (screen: SettingsSubScreen) => void;
  shopName: string;
  sharingPreference: SharingPreference;
  customShareTemplate: string;
  cloudServerUrl: string;
  language: AppLanguage;
  appearanceDensity: AppDensity;
  showPopupCalculator: boolean;
  security: SecuritySettings;
  products: Product[];
  customers: Customer[];
  bills: Bill[];
  pendingSync: number;
  lastSync: string;
  offline: boolean;
  isSyncing: boolean;
  storeId?: string;
  account?: OwnerAccountProfile | null;
  devices?: OwnerDeviceInfo[];
  onUpdateShopName: (name: string) => void;
  onUpdateSharingPreference: (pref: SharingPreference) => void;
  onUpdateCustomShareTemplate: (template: string) => void;
  onUpdateCloudServerUrl: (url: string) => void;
  onUpdateLanguage: (lang: AppLanguage) => void;
  onUpdateAppearanceDensity: (density: AppDensity) => void;
  onUpdateShowPopupCalculator: (show: boolean) => void;
  onUpdateSecurity: (next: SecuritySettings) => void;
  onLockNow: () => void;
  onReplaySplash: () => void;
  onSyncNow: () => void;
  onPullCloudRestore: () => Promise<void>;
  onOpenAccountAuth: (mode: 'register' | 'login' | 'recover') => void;
  onRefreshDevices: () => Promise<void>;
  onRevokeDevice: (deviceId: string) => Promise<void>;
  onRotateRecoveryKey: () => Promise<string | null>;
  onCreateCloudSnapshot: () => Promise<void>;
  onLogoutDevice: () => Promise<void>;
  onRequestDeleteAccount: () => void;
  onDownloadBackup: () => void;
  onRestoreBackup: (parsed: KiranaAppState) => void;
  onRequestClearAllData: () => void;
  onOpenReceipt: (bill: Bill) => void;
  onNotify: (msg: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  subScreen,
  onSubScreenChange,
  shopName,
  sharingPreference,
  customShareTemplate,
  cloudServerUrl,
  language,
  appearanceDensity,
  showPopupCalculator,
  security,
  products,
  customers,
  bills,
  pendingSync,
  lastSync,
  offline,
  isSyncing,
  storeId,
  account,
  devices = [],
  onUpdateShopName,
  onUpdateSharingPreference,
  onUpdateCustomShareTemplate,
  onUpdateCloudServerUrl,
  onUpdateLanguage,
  onUpdateAppearanceDensity,
  onUpdateShowPopupCalculator,
  onUpdateSecurity,
  onLockNow,
  onReplaySplash,
  onSyncNow,
  onPullCloudRestore,
  onOpenAccountAuth,
  onRefreshDevices,
  onRevokeDevice,
  onRotateRecoveryKey,
  onCreateCloudSnapshot,
  onLogoutDevice,
  onRequestDeleteAccount,
  onDownloadBackup,
  onRestoreBackup,
  onRequestClearAllData,
  onOpenReceipt,
  onNotify,
}) => {
  const [shopInput, setShopInput] = useState(shopName);
  const [templateInput, setTemplateInput] = useState(
    customShareTemplate || DEFAULT_SHARE_TEMPLATE
  );
  const [serverUrlInput, setServerUrlInput] = useState(cloudServerUrl || '');
  const [showStoreDanger, setShowStoreDanger] = useState(false);
  const [rotatedKeyBanner, setRotatedKeyBanner] = useState<string | null>(null);
  const [accountBusy, setAccountBusy] = useState(false);
  const [pendingRestoreState, setPendingRestoreState] = useState<KiranaAppState | null>(null);
  const restoreFileRef = useRef<HTMLInputElement | null>(null);

  const handleRestoreFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const validation = validateBackupData(parsed);
      if (!validation.ok) {
        onNotify(validation.error);
        return;
      }
      setPendingRestoreState(validation.state);
    } catch {
      onNotify('Invalid or unreadable JSON backup file');
    }
  };

  const menuCards: {
    id: Exclude<SettingsSubScreen, 'menu'>;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    iconTone: string;
  }[] = [
    {
      id: 'profit',
      title: 'Profit & Loss Analysis',
      subtitle: 'Analyze business performance and profitability.',
      icon: <TrendingUp className="w-5 h-5" />,
      iconTone: 'bg-emerald-50 text-emerald-700',
    },
    {
      id: 'history',
      title: 'Business History',
      subtitle: 'View all bills and business transactions.',
      icon: <History className="w-5 h-5" />,
      iconTone: 'bg-blue-50 text-blue-700',
    },
    {
      id: 'backup',
      title: 'Offline & Cloud Backup',
      subtitle: 'Manage synchronization, backup, and restoration.',
      icon: <Cloud className="w-5 h-5" />,
      iconTone: 'bg-indigo-50 text-indigo-700',
    },
    {
      id: 'sharing',
      title: 'Sharing Preferences',
      subtitle: 'Manage WhatsApp, SMS, and customer messages.',
      icon: <MessageCircle className="w-5 h-5" />,
      iconTone: 'bg-emerald-50 text-[#1ebe5d]',
    },
    {
      id: 'security',
      title: 'Security & App Lock',
      subtitle: 'Configure PIN lock, biometric authentication, and protection.',
      icon: <ShieldCheck className="w-5 h-5" />,
      iconTone: 'bg-rose-50 text-rose-700',
    },
    {
      id: 'preferences',
      title: 'App Preferences',
      subtitle: 'Language, appearance, and general application preferences.',
      icon: <SlidersHorizontal className="w-5 h-5" />,
      iconTone: 'bg-slate-100 text-slate-700',
    },
  ];

  const subTitles: Record<Exclude<SettingsSubScreen, 'menu'>, string> = {
    profit: 'Profit & Loss Analysis',
    history: 'Business History',
    backup: 'Offline & Cloud Backup',
    sharing: 'Sharing Preferences',
    security: 'Security & App Lock',
    preferences: 'App Preferences',
  };

  if (subScreen === 'menu') {
    return (
      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900">Settings</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {language === 'ur'
              ? 'کاروباری رپورٹس، بیک اپ، شیئرنگ اور ایپ سیٹنگز'
              : 'Analytics, complete history, backup, sharing, security & preferences'}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {menuCards.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSubScreenChange(item.id)}
              className="w-full text-left bg-white border border-slate-200 hover:border-emerald-300 rounded-2xl p-4 flex items-center justify-between gap-3 transition-all active:scale-[0.99]"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${item.iconTone}`}
                >
                  {item.icon}
                </div>
                <div className="min-w-0">
                  <div className="font-bold text-sm sm:text-base text-slate-900 truncate">
                    {item.title}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 line-clamp-2">
                    {item.subtitle}
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => onSubScreenChange('menu')}
          aria-label="Back to Settings"
          className="min-h-[42px] min-w-[42px] rounded-xl bg-white border border-slate-200 hover:bg-slate-50 flex items-center justify-center text-slate-700 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div>
          <h2 className="text-lg sm:text-xl font-extrabold text-slate-900">
            {subTitles[subScreen]}
          </h2>
          <p className="text-xs text-slate-500">Settings &rsaquo; {subTitles[subScreen]}</p>
        </div>
      </div>

      {subScreen === 'profit' && <ProfitAnalysisView products={products} bills={bills} />}

      {subScreen === 'history' && (
        <BusinessHistoryView
          bills={bills}
          customers={customers}
          onOpenReceipt={onOpenReceipt}
          compact={appearanceDensity === 'compact'}
        />
      )}

      {subScreen === 'backup' && (
        <div className="space-y-5">
          {/* Cloud Phone Account & Multi-Device Recovery */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  {account ? <UserCheck className="w-5 h-5" /> : <Smartphone className="w-5 h-5" />}
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {account ? 'Cloud Account Linked' : 'Phone Account & Multi-Device Sync'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {account
                      ? `${account.phone} · Account ID: ${account.accountId}`
                      : 'Register your mobile number to restore all products, Khata & receipts after reinstalling or signing in on another device.'}
                  </p>
                </div>
              </div>
              {account && (
                <button
                  type="button"
                  onClick={() => void onLogoutDevice()}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out Device</span>
                </button>
              )}
            </div>

            {!account ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  disabled={offline}
                  onClick={() => onOpenAccountAuth('register')}
                  className="min-h-[44px] px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2"
                >
                  <Smartphone className="w-4 h-4" />
                  <span>Register Phone Number</span>
                </button>
                <button
                  type="button"
                  disabled={offline}
                  onClick={() => onOpenAccountAuth('login')}
                  className="min-h-[44px] px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2"
                >
                  <HardDriveDownload className="w-4 h-4" />
                  <span>Sign In / Restore Data</span>
                </button>
                <button
                  type="button"
                  disabled={offline}
                  onClick={() => onOpenAccountAuth('recover')}
                  className="min-h-[44px] px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-bold rounded-xl flex items-center justify-center gap-2"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>Recover With Key</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3 pt-2 border-t border-slate-100">
                {rotatedKeyBanner && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                    <div className="font-bold">New Account Recovery Key Generated (Save Safely):</div>
                    <div className="font-mono font-extrabold text-sm select-all">{rotatedKeyBanner}</div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    disabled={offline || accountBusy}
                    onClick={async () => {
                      setAccountBusy(true);
                      try {
                        await onPullCloudRestore();
                      } finally {
                        setAccountBusy(false);
                      }
                    }}
                    className="min-h-[42px] px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-bold rounded-xl flex items-center justify-center gap-2"
                  >
                    <HardDriveDownload className="w-4 h-4" />
                    <span>Pull Cloud Restore</span>
                  </button>
                  <button
                    type="button"
                    disabled={offline || accountBusy}
                    onClick={async () => {
                      setAccountBusy(true);
                      try {
                        const key = await onRotateRecoveryKey();
                        if (key) setRotatedKeyBanner(key);
                      } finally {
                        setAccountBusy(false);
                      }
                    }}
                    className="min-h-[42px] px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-bold rounded-xl flex items-center justify-center gap-2"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>New Recovery Key</span>
                  </button>
                  <button
                    type="button"
                    disabled={offline || accountBusy}
                    onClick={async () => {
                      setAccountBusy(true);
                      try {
                        await onCreateCloudSnapshot();
                      } finally {
                        setAccountBusy(false);
                      }
                    }}
                    className="min-h-[42px] px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-bold rounded-xl flex items-center justify-center gap-2"
                  >
                    <Cloud className="w-4 h-4" />
                    <span>Cloud Snapshot</span>
                  </button>
                </div>

                {/* Connected Devices */}
                <div className="pt-2 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">
                      Connected Devices ({devices.filter((d) => !d.revokedAt).length})
                    </span>
                    <button
                      type="button"
                      disabled={offline}
                      onClick={() => void onRefreshDevices()}
                      className="text-[11px] font-semibold text-emerald-700 hover:underline"
                    >
                      Refresh Devices
                    </button>
                  </div>
                  {devices.length === 0 ? (
                    <div className="text-xs text-slate-500 p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                      Current device: {account.deviceName || 'Owner Device'}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {devices
                        .filter((d) => !d.revokedAt)
                        .map((dev) => (
                          <div
                            key={dev.deviceId}
                            className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Laptop className="w-4 h-4 text-slate-500 shrink-0" />
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 truncate">
                                  {dev.deviceName} {dev.current ? '(This Device)' : ''}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  Last active: {formatDate(dev.lastSeenAt)}
                                </div>
                              </div>
                            </div>
                            {!dev.current && (
                              <button
                                type="button"
                                disabled={offline}
                                onClick={() => void onRevokeDevice(dev.deviceId)}
                                className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold text-[11px] shrink-0"
                              >
                                Revoke
                              </button>
                            )}
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Offline &amp; Cloud Backup Status
              </h3>
              <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                  <span className="block text-slate-500">Connection Status</span>
                  <span
                    className={`font-bold mt-0.5 block ${
                      offline ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    {offline ? 'Offline (Local Storage)' : 'Online'}
                  </span>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                  <span className="block text-slate-500">Pending Sync Count</span>
                  <span className="font-bold text-slate-900 tabular-nums mt-0.5 block">
                    {pendingSync}
                  </span>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                  <span className="block text-slate-500">Last Successful Sync</span>
                  <span className="font-bold text-slate-900 tabular-nums mt-0.5 block">
                    {formatDate(lastSync) || 'Not synced yet'}
                  </span>
                </div>
              </div>

              {storeId && (
                <div className="mt-2 text-[11px] text-slate-500 font-mono">
                  Store ID: {storeId}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mt-4">
                <button
                  type="button"
                  onClick={onSyncNow}
                  disabled={isSyncing}
                  className="min-h-[44px] px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors"
                >
                  <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>{isSyncing ? 'Syncing...' : 'Sync Backup Now'}</span>
                </button>
                <button
                  type="button"
                  onClick={onDownloadBackup}
                  className="min-h-[44px] px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>Download JSON Backup</span>
                </button>
                <button
                  type="button"
                  onClick={() => restoreFileRef.current?.click()}
                  className="min-h-[44px] px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors"
                >
                  <Upload className="w-4 h-4" />
                  <span>Restore Backup</span>
                </button>
                <input
                  ref={restoreFileRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleRestoreFileChange}
                  className="hidden"
                />
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = serverUrlInput.trim();
                if (!isValidCloudServerUrl(trimmed)) {
                  onNotify('Remote cloud servers must use HTTPS (e.g. https://your-server.com)');
                  return;
                }
                onUpdateCloudServerUrl(trimmed);
              }}
              className="pt-3 border-t border-slate-100 space-y-2"
            >
              <label htmlFor="cloud-server-url" className="block text-xs font-semibold text-slate-700">
                Live Portal &amp; Cloud Sync Server URL (HTTPS Required for Remote Sync)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Globe className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="cloud-server-url"
                    type="url"
                    value={serverUrlInput}
                    onChange={(e) => setServerUrlInput(e.target.value)}
                    placeholder="https://your-khatapos-server.com"
                    className="w-full min-h-[42px] pl-10 pr-3.5 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <button
                  type="submit"
                  className="min-h-[42px] px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl whitespace-nowrap"
                >
                  Save Server URL
                </button>
              </div>
            </form>

            <div className="pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowStoreDanger((prev) => !prev)}
                className="w-full min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 flex items-center justify-between rounded-xl hover:bg-slate-50 transition-colors"
              >
                <span>Advanced / Erase Store Data</span>
                {showStoreDanger ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>

              {showStoreDanger && (
                <div className="mt-2 space-y-2.5">
                  <div className="p-3.5 bg-rose-50/70 border border-rose-200 rounded-xl flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs text-rose-900">
                      Permanently erase all products, customers, Khata records, and bills from this device. PIN or Biometric verification is required.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setShowStoreDanger(false);
                        onRequestClearAllData();
                      }}
                      className="min-h-[40px] px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Erase Local Data...</span>
                    </button>
                  </div>

                  {account && (
                    <div className="p-3.5 bg-rose-50/70 border border-rose-200 rounded-xl flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs text-rose-900">
                        Permanently delete your Cloud Account ({account.phone}), all synced cloud backups, shared customer links, and all local store records.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setShowStoreDanger(false);
                          onRequestDeleteAccount();
                        }}
                        className="min-h-[40px] px-4 py-2 bg-rose-800 hover:bg-rose-900 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Cloud Account...</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {subScreen === 'sharing' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 uppercase tracking-tight">
                CUSTOMER SHARING PREFERENCES
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Choose the default channel used when sharing a customer's personal Khata ledger
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onUpdateSharingPreference('whatsapp')}
                aria-pressed={sharingPreference === 'whatsapp'}
                className={`p-3.5 rounded-2xl border text-left flex items-start gap-3 transition-all ${
                  sharingPreference === 'whatsapp'
                    ? 'border-[#25D366] bg-emerald-50/70 ring-1 ring-[#25D366]'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="w-9 h-9 rounded-xl bg-[#25D366] text-white flex items-center justify-center shrink-0">
                  <MessageCircle className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900">WhatsApp Sharing</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Default sharing method with rich website preview card
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onUpdateSharingPreference('sms')}
                aria-pressed={sharingPreference === 'sms'}
                className={`p-3.5 rounded-2xl border text-left flex items-start gap-3 transition-all ${
                  sharingPreference === 'sms'
                    ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <MessageSquare className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900">SMS Sharing</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Opens your phone's default SMS messaging app with statement link
                  </div>
                </div>
              </button>
            </div>

            <div className="pt-2 border-t border-slate-100 space-y-2">
              <label htmlFor="share-msg-template" className="block text-xs font-semibold text-slate-700">
                Editable Message Template
              </label>
              <textarea
                id="share-msg-template"
                rows={5}
                value={templateInput}
                onChange={(e) => setTemplateInput(e.target.value)}
                className="w-full p-3 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 leading-relaxed"
              />
              <p className="text-[11px] text-slate-500">
                Placeholders: <code>{'{customerName}'}</code>, <code>{'{businessName}'}</code>,{' '}
                <code>{'{balance}'}</code>, <code>{'{ledgerLink}'}</code>
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onUpdateCustomShareTemplate(templateInput.trim())}
                  className="min-h-[40px] px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-xl transition-colors"
                >
                  Save Message Template
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTemplateInput(DEFAULT_SHARE_TEMPLATE);
                    onUpdateCustomShareTemplate('');
                  }}
                  className="min-h-[40px] px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition-colors"
                >
                  Reset Default
                </button>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-start gap-3">
              <Link2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="text-xs text-slate-600 leading-relaxed">
                <strong className="text-slate-900">Customer Ledger Link Sharing:</strong> Every customer gets a private read-only web link showing their top Customer View summary and complete ledger. Manage or revoke individual customer links anytime from Khata &rarr; Customer Settings.
              </div>
            </div>
          </div>
        </div>
      )}

      {subScreen === 'security' && (
        <SecuritySettingsView
          security={security}
          onUpdateSecurity={onUpdateSecurity}
          onLockNow={onLockNow}
          onNotify={onNotify}
        />
      )}

      {subScreen === 'preferences' && (
        <div className="space-y-5">
          {/* Business Identity */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="KhataPOS Logo"
                  className="w-11 h-11 rounded-xl border border-slate-200 shrink-0"
                />
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Store Name &amp; App Install
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Shop name is optional — leave blank to display KhataPOS on receipts &amp; header
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <PWAInstallButton compact />
                <button
                  type="button"
                  onClick={onReplaySplash}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Preview Launch Logo</span>
                </button>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                onUpdateShopName(shopInput.trim());
              }}
              className="flex flex-col sm:flex-row gap-2.5"
            >
              <div className="relative flex-1">
                <Store className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={shopInput}
                  onChange={(e) => setShopInput(e.target.value)}
                  placeholder="Optional: e.g. Al-Madina Kirana, Bismillah Store..."
                  aria-label="Shop name optional"
                  className="w-full min-h-[44px] pl-10 pr-4 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <div className="flex gap-2 shrink-0">
                <button
                  type="submit"
                  className="min-h-[44px] px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-xl transition-colors whitespace-nowrap"
                >
                  Save Shop Name
                </button>
                {shopName.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setShopInput('');
                      onUpdateShopName('');
                    }}
                    className="min-h-[44px] px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold rounded-xl transition-colors whitespace-nowrap"
                  >
                    Clear
                  </button>
                )}
              </div>
            </form>
          </div>

          {/* Language & Appearance Preferences */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">Language &amp; Appearance</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Customize owner interface labels and list spacing
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                  App Language Labels
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateLanguage('en')}
                    className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold transition-all ${
                      language === 'en'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    English (Default)
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateLanguage('ur')}
                    className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold transition-all ${
                      language === 'ur'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    English + Urdu Labels
                  </button>
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Display Density
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateAppearanceDensity('comfortable')}
                    className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold transition-all ${
                      appearanceDensity === 'comfortable'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Comfortable (Standard)
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateAppearanceDensity('compact')}
                    className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold transition-all ${
                      appearanceDensity === 'compact'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Compact Lists
                  </button>
                </div>
              </div>

              {/* Popup Calculator Toggle */}
              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0 mt-0.5">
                    <Calculator className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-slate-900">Popup Calculator</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Show or hide the floating calculator button in the application header.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showPopupCalculator}
                  aria-label="Popup Calculator"
                  onClick={() => onUpdateShowPopupCalculator(!showPopupCalculator)}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-emerald-600 ${
                    showPopupCalculator ? 'bg-emerald-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition duration-200 ${
                      showPopupCalculator ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {pendingRestoreState && (
        <DeleteWarningModal
          title="Restore Store Backup?"
          warningMessage={`Validated backup contains ${pendingRestoreState.products.length} products, ${pendingRestoreState.customers.length} customers, and ${pendingRestoreState.bills.length} bills. Restoring will replace current inventory, bills, and customer Khata entries while keeping your PIN & biometric settings.`}
          confirmLabel="Restore Backup Now"
          onCancel={() => setPendingRestoreState(null)}
          onConfirm={() => {
            const restored = pendingRestoreState;
            setPendingRestoreState(null);
            onRestoreBackup(restored);
          }}
        />
      )}
    </div>
  );
};
