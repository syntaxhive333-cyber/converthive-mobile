import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, FlatList, Modal, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import * as Network from 'expo-network';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';

import { CATALOGUE, CATEGORIES, OUTPUTS, OUTPUT_LABELS, SERVER_ONLY_EXTS } from './lib/catalogue';
import { convertFile, mergePdfFiles, zipResults, requestOnlinePro, extOf, formatSize } from './lib/engine';
import { updateInfo, checkForUpdate, downloadUpdate, restartToInstall, launchUpdateCheck } from './lib/updates';

const VIOLET = '#6D28D9';
const VIOLET_DARK = '#2E1065';
const AMBER = '#F59E0B';
const BG = '#F7F5FF';
const CARD = '#FFFFFF';
const INK = '#1E1B2E';
const MUTED = '#6B6785';
const GREEN = '#059669';

const HISTORY_KEY = 'converthive-history-v1';
const TABS = [
  { key: 'home', label: 'Home', icon: 'home' },
  { key: 'tools', label: 'Tools', icon: 'grid' },
  { key: 'history', label: 'History', icon: 'time' },
  { key: 'pro', label: 'Pro', icon: 'star' },
  { key: 'settings', label: 'Settings', icon: 'settings' },
];

export default function App() {
  const [tab, setTab] = useState('home');
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState([]);
  const [convertOpen, setConvertOpen] = useState(false);
  const [history, setHistory] = useState([]);
  const [updateBanner, setUpdateBanner] = useState(false);
  const idRef = useRef(1);
  const historyRef = useRef([]);
  historyRef.current = history;

  const refreshNetwork = useCallback(async () => {
    try {
      const state = await Network.getNetworkStateAsync();
      setOnline(!!state.isConnected && state.isInternetReachable !== false);
    } catch (e) { /* badge only — never blocks conversion */ }
  }, []);

  useEffect(() => {
    refreshNetwork();
    const sub = Network.addNetworkStateListener((state) => {
      setOnline(!!state.isConnected && state.isInternetReachable !== false);
    });
    AsyncStorage.getItem(HISTORY_KEY).then((raw) => {
      if (raw) { try { setHistory(JSON.parse(raw)); } catch (e) {} }
    });
    launchUpdateCheck().then((status) => { if (status === 'available') setUpdateBanner(true); });
    return () => sub && sub.remove && sub.remove();
  }, [refreshNetwork]);

  const saveHistory = useCallback(async (items) => {
    setHistory(items);
    try { await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 100))); } catch (e) {}
  }, []);

  const addHistory = useCallback((entry) => {
    saveHistory([entry, ...historyRef.current]);
  }, [saveHistory]);

  const addFiles = useCallback((assets) => {
    const items = assets.map((a) => {
      const ext = extOf(a.name);
      const outputs = OUTPUTS[ext] || [];
      return {
        id: idRef.current++,
        uri: a.uri, name: a.name, size: a.size || a.fileSize || 0,
        to: outputs[0] || null,
        status: outputs.length ? 'ready' : 'online-pro',
        result: null, error: null,
        quality: 0.9, maxWidth: 0, rotate: 0, pageRange: '1',
      };
    });
    setQueue((q) => [...q, ...items]);
    setConvertOpen(true);
  }, []);

  const pickDocuments = useCallback(async () => {
    const res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    if (!res.canceled && res.assets?.length) addFiles(res.assets);
  }, [addFiles]);

  const pickImages = useCallback(async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { Alert.alert('Permission needed', 'Allow photo access to pick images, or use Pick files instead.'); return; }
    const res = await ImagePicker.launchImageLibraryAsync({ allowsMultipleSelection: true, quality: 1 });
    if (!res.canceled && res.assets?.length) {
      addFiles(res.assets.map((a) => ({
        uri: a.uri,
        name: a.fileName || `photo-${Date.now()}.${(a.mimeType || 'image/jpeg').split('/')[1] || 'jpg'}`,
        size: a.fileSize || 0,
      })));
    }
  }, [addFiles]);

  const updateItem = (id, patch) => setQueue((q) => q.map((i) => (i.id === id ? { ...i, ...patch } : i)));

  const convertOne = useCallback(async (item) => {
    if (!item.to) {
      const r = await requestOnlinePro(item, null, online);
      updateItem(item.id, { status: 'error', error: r.message });
      return null;
    }
    updateItem(item.id, { status: 'working', error: null });
    try {
      const result = await convertFile(item, item.to, {
        quality: item.quality, maxWidth: item.maxWidth, rotate: item.rotate, pageRange: item.pageRange,
      });
      updateItem(item.id, { status: 'done', result });
      addHistory({
        id: `${Date.now()}-${item.id}`, name: result.name, uri: result.uri, size: result.size,
        from: item.name, to: item.to, at: new Date().toISOString(),
      });
      return result;
    } catch (e) {
      const msg = e.message === 'ONLINE_PRO'
        ? (await requestOnlinePro(item, item.to, online)).message
        : e.message;
      updateItem(item.id, { status: 'error', error: msg });
      return null;
    }
  }, [online, addHistory]);

  const convertAll = useCallback(async () => {
    for (const item of queue) {
      if (item.status === 'ready' || item.status === 'error' || item.status === 'online-pro') await convertOne(item);
    }
  }, [queue, convertOne]);

  const shareFile = useCallback(async (uri, name) => {
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, { dialogTitle: `Share ${name}` });
    } else {
      Alert.alert('Saved', `Saved in the app folder:\n${name}`);
    }
  }, []);

  const doneResults = queue.filter((i) => i.status === 'done' && i.result).map((i) => i.result);
  const pdfItems = queue.filter((i) => extOf(i.name) === 'pdf');

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <View>
          <Text style={styles.brand}>ConvertHive</Text>
          <Text style={styles.brandSub}>by Syntax Hive · works offline</Text>
        </View>
        <View style={[styles.badge, online ? styles.badgeOnline : styles.badgeOffline]} accessibilityLabel={online ? 'Online' : 'Offline, conversions still work'}>
          <Ionicons name={online ? 'wifi' : 'cloud-offline'} size={14} color="#fff" />
          <Text style={styles.badgeText}>{online ? 'Online' : 'Offline'}</Text>
        </View>
      </View>

      {updateBanner && (
        <Pressable style={styles.updateBanner} onPress={() => { setUpdateBanner(false); setTab('settings'); }} accessibilityRole="button">
          <Ionicons name="download" size={16} color={VIOLET_DARK} />
          <Text style={styles.updateBannerText}>Update available — tap to install</Text>
        </Pressable>
      )}

      <View style={{ flex: 1 }}>
        {tab === 'home' && (
          <HomeScreen online={online} onPick={pickDocuments} onPickImages={pickImages}
            onTool={() => setTab('tools')} queueCount={queue.length} onOpenConvert={() => setConvertOpen(true)} />
        )}
        {tab === 'tools' && <ToolsScreen onPick={pickDocuments} />}
        {tab === 'history' && (
          <HistoryScreen history={history} onShare={shareFile} onClear={() => saveHistory([])} />
        )}
        {tab === 'pro' && <ProScreen />}
        {tab === 'settings' && <SettingsScreen online={online} />}
      </View>

      <View style={styles.tabBar}>
        {TABS.map((t) => (
          <Pressable key={t.key} style={styles.tabItem} onPress={() => setTab(t.key)}
            accessibilityRole="button" accessibilityLabel={t.label} accessibilityState={{ selected: tab === t.key }}>
            <Ionicons name={t.icon} size={22} color={tab === t.key ? VIOLET : MUTED} />
            <Text style={[styles.tabLabel, tab === t.key && { color: VIOLET, fontWeight: '700' }]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      <Modal visible={convertOpen} animationType="slide" onRequestClose={() => setConvertOpen(false)}>
        <View style={styles.modalRoot}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Convert</Text>
            <Pressable onPress={() => setConvertOpen(false)} accessibilityLabel="Close converter" style={styles.iconBtn}>
              <Ionicons name="close" size={24} color={INK} />
            </Pressable>
          </View>
          <Text style={styles.muted}>
            {online ? 'Offline tools run on your phone. Files never leave the device.' : 'You are offline — all Offline tools below still work fully.'}
          </Text>

          <FlatList
            data={queue}
            keyExtractor={(i) => String(i.id)}
            contentContainerStyle={{ paddingVertical: 12, gap: 12 }}
            ListEmptyComponent={<Text style={styles.muted}>No files yet. Pick files to start.</Text>}
            renderItem={({ item }) => (
              <QueueCard item={item} online={online}
                onChange={(patch) => updateItem(item.id, patch)}
                onConvert={() => convertOne(item)}
                onShare={() => item.result && shareFile(item.result.uri, item.result.name)}
                onRemove={() => setQueue((q) => q.filter((i) => i.id !== item.id))} />
            )}
          />

          <View style={styles.modalActions}>
            <Pressable style={[styles.btn, styles.btnGhost]} onPress={pickDocuments} accessibilityRole="button">
              <Text style={styles.btnGhostText}>Add files</Text>
            </Pressable>
            {pdfItems.length > 1 && (
              <Pressable style={[styles.btn, styles.btnGhost]} accessibilityRole="button"
                onPress={async () => {
                  try {
                    const merged = await mergePdfFiles(pdfItems);
                    addHistory({ id: `${Date.now()}-merge`, name: merged.name, uri: merged.uri, size: merged.size, from: `${pdfItems.length} PDFs`, to: 'merge', at: new Date().toISOString() });
                    Alert.alert('Merged', `${merged.name} saved.`, [
                      { text: 'Share', onPress: () => shareFile(merged.uri, merged.name) },
                      { text: 'OK' },
                    ]);
                  } catch (e) { Alert.alert('Merge failed', e.message); }
                }}>
                <Text style={styles.btnGhostText}>Merge PDFs</Text>
              </Pressable>
            )}
            {doneResults.length > 1 && (
              <Pressable style={[styles.btn, styles.btnGhost]} accessibilityRole="button"
                onPress={async () => {
                  const z = await zipResults(doneResults);
                  shareFile(z.uri, z.name);
                }}>
                <Text style={styles.btnGhostText}>Share all ZIP</Text>
              </Pressable>
            )}
            <Pressable style={[styles.btn, styles.btnPrimary, { flex: 1 }]} onPress={convertAll} accessibilityRole="button">
              <Text style={styles.btnPrimaryText}>Convert all</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function QueueCard({ item, online, onChange, onConvert, onShare, onRemove }) {
  const ext = extOf(item.name);
  const outputs = OUTPUTS[ext] || [];
  const isImage = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext);
  return (
    <View style={styles.card}>
      <View style={styles.rowBetween}>
        <View style={{ flex: 1 }}>
          <Text style={styles.fileName} numberOfLines={1}>{item.name}</Text>
          <Text style={styles.muted}>{ext.toUpperCase() || 'FILE'} · {formatSize(item.size)}</Text>
        </View>
        <Pressable onPress={onRemove} accessibilityLabel={`Remove ${item.name}`} style={styles.iconBtn}>
          <Ionicons name="trash-outline" size={20} color={MUTED} />
        </Pressable>
      </View>

      {outputs.length ? (
        <>
          <Text style={styles.label}>Convert to (offline)</Text>
          <View style={styles.chipRow}>
            {outputs.map((o) => (
              <Pressable key={o} onPress={() => onChange({ to: o, status: 'ready', result: null, error: null })}
                style={[styles.chip, item.to === o && styles.chipActive]} accessibilityRole="button"
                accessibilityState={{ selected: item.to === o }}>
                <Text style={[styles.chipText, item.to === o && styles.chipTextActive]}>{OUTPUT_LABELS[o] || o.toUpperCase()}</Text>
              </Pressable>
            ))}
          </View>
          {isImage && item.to !== 'pdf' && (
            <View style={styles.chipRow}>
              {[0.6, 0.8, 0.9, 1].map((q) => (
                <Pressable key={q} onPress={() => onChange({ quality: q })}
                  style={[styles.chipSmall, item.quality === q && styles.chipActive]} accessibilityRole="button">
                  <Text style={[styles.chipText, item.quality === q && styles.chipTextActive]}>Q{Math.round(q * 100)}</Text>
                </Pressable>
              ))}
              {[0, 800, 1280, 1920].map((w) => (
                <Pressable key={w} onPress={() => onChange({ maxWidth: w })}
                  style={[styles.chipSmall, item.maxWidth === w && styles.chipActive]} accessibilityRole="button">
                  <Text style={[styles.chipText, item.maxWidth === w && styles.chipTextActive]}>{w ? `${w}px` : 'Full size'}</Text>
                </Pressable>
              ))}
              <Pressable onPress={() => onChange({ rotate: (item.rotate + 90) % 360 })}
                style={styles.chipSmall} accessibilityRole="button">
                <Text style={styles.chipText}>Rotate {item.rotate}°</Text>
              </Pressable>
            </View>
          )}
          {item.to === 'extract-pdf' && (
            <TextInput style={styles.input} value={item.pageRange}
              onChangeText={(v) => onChange({ pageRange: v })}
              placeholder="Pages e.g. 1-3,5" accessibilityLabel="Page range" />
          )}
        </>
      ) : (
        <Text style={styles.onlineNote}>
          {SERVER_ONLY_EXTS.includes(ext)
            ? (online ? 'Pro server-engine tool (internet). Coming in the backend phase.' : 'Pro server-engine tool — needs internet. Offline tools still work.')
            : 'This format is not supported offline yet.'}
        </Text>
      )}

      {item.status === 'error' && <Text style={styles.error}>{item.error}</Text>}
      {item.status === 'done' && item.result && (
        <Text style={styles.success}>Done: {item.result.name} · {formatSize(item.result.size)} (saved in app)</Text>
      )}

      <View style={styles.rowGap}>
        <Pressable style={[styles.btn, styles.btnPrimary, { flex: 1 }]} onPress={onConvert}
          disabled={item.status === 'working'} accessibilityRole="button">
          {item.status === 'working'
            ? <ActivityIndicator color="#fff" />
            : <Text style={styles.btnPrimaryText}>{item.status === 'done' ? 'Convert again' : 'Convert offline'}</Text>}
        </Pressable>
        {item.status === 'done' && (
          <Pressable style={[styles.btn, styles.btnAmber]} onPress={onShare} accessibilityRole="button">
            <Ionicons name="share-outline" size={18} color={VIOLET_DARK} />
            <Text style={styles.btnAmberText}>Share / Save</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

function HomeScreen({ online, onPick, onPickImages, onTool, queueCount, onOpenConvert }) {
  const popular = CATALOGUE.filter((c) => c.status === 'offline').slice(0, 6);
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.hero}>
        <Text style={styles.heroTitle}>Convert anything.{'\n'}Even offline.</Text>
        <Text style={styles.heroSub}>
          Word, PDF, Excel, images and data — converted privately on your phone.
          No internet needed, formatting kept.
        </Text>
        <Pressable style={styles.heroBtn} onPress={onPick} accessibilityRole="button">
          <Ionicons name="cloud-upload-outline" size={20} color={VIOLET_DARK} />
          <Text style={styles.heroBtnText}>Pick files to convert</Text>
        </Pressable>
        <Pressable style={styles.heroBtnGhost} onPress={onPickImages} accessibilityRole="button">
          <Ionicons name="images-outline" size={18} color="#fff" />
          <Text style={styles.heroBtnGhostText}>Pick photos</Text>
        </Pressable>
        {queueCount > 0 && (
          <Pressable onPress={onOpenConvert} accessibilityRole="button">
            <Text style={styles.heroLink}>{queueCount} file(s) in converter →</Text>
          </Pressable>
        )}
      </View>

      <View style={styles.card}>
        <View style={styles.rowGap}>
          <Ionicons name={online ? 'wifi' : 'cloud-offline'} size={20} color={online ? GREEN : AMBER} />
          <Text style={styles.cardTitle}>{online ? 'Online — everything available' : 'Offline — conversions still work'}</Text>
        </View>
        <Text style={styles.muted}>
          All Offline tools run 100% on this device. Only Pro server-engine tools
          (exact-layout Office, OCR, audio/video) need internet.
        </Text>
      </View>

      <Text style={styles.sectionTitle}>Popular offline tools</Text>
      {popular.map((t) => (
        <Pressable key={`${t.from}-${t.to}`} style={styles.toolRow} onPress={onPick} accessibilityRole="button">
          <View style={{ flex: 1 }}>
            <Text style={styles.toolName}>{t.from} → {t.to}</Text>
            <Text style={styles.muted}>{t.note}</Text>
          </View>
          <Text style={styles.offlinePill}>OFFLINE</Text>
        </Pressable>
      ))}
      <Pressable style={[styles.btn, styles.btnGhost]} onPress={onTool} accessibilityRole="button">
        <Text style={styles.btnGhostText}>See all tools</Text>
      </Pressable>
    </ScrollView>
  );
}

function ToolsScreen({ onPick }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const tools = useMemo(() => CATALOGUE.filter((t) =>
    (category === 'All' || t.category === category) &&
    (`${t.from} ${t.to} ${t.note}`.toLowerCase().includes(query.trim().toLowerCase()))
  ), [query, category]);
  return (
    <View style={{ flex: 1 }}>
      <View style={{ padding: 16, paddingBottom: 0 }}>
        <TextInput style={styles.input} value={query} onChangeText={setQuery}
          placeholder="Search tools — e.g. Word, PDF, JPG" accessibilityLabel="Search tools" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 10 }}>
          {CATEGORIES.map((c) => (
            <Pressable key={c} onPress={() => setCategory(c)}
              style={[styles.chip, category === c && styles.chipActive]} accessibilityRole="button">
              <Text style={[styles.chipText, category === c && styles.chipTextActive]}>{c}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
      <FlatList data={tools} keyExtractor={(t) => `${t.from}-${t.to}-${t.category}`}
        contentContainerStyle={{ padding: 16, paddingTop: 4, gap: 10 }}
        renderItem={({ item }) => (
          <Pressable style={styles.toolRow} onPress={onPick} accessibilityRole="button"
            accessibilityLabel={`${item.from} to ${item.to}, ${item.status}`}>
            <View style={{ flex: 1 }}>
              <Text style={styles.toolName}>{item.from} → {item.to}</Text>
              <Text style={styles.muted}>{item.note}</Text>
            </View>
            <Text style={item.status === 'offline' ? styles.offlinePill : styles.onlinePill}>
              {item.status === 'offline' ? 'OFFLINE' : 'ONLINE PRO'}
            </Text>
          </Pressable>
        )} />
    </View>
  );
}

function HistoryScreen({ history, onShare, onClear }) {
  return (
    <FlatList data={history} keyExtractor={(h) => h.id}
      contentContainerStyle={{ padding: 16, gap: 10 }}
      ListHeaderComponent={(
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Conversion history</Text>
          {history.length > 0 && (
            <Pressable onPress={onClear} accessibilityRole="button"><Text style={styles.clearText}>Clear</Text></Pressable>
          )}
        </View>
      )}
      ListEmptyComponent={<Text style={styles.muted}>Nothing converted yet. Your results will appear here, saved on this device.</Text>}
      renderItem={({ item }) => (
        <View style={styles.toolRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.toolName} numberOfLines={1}>{item.name}</Text>
            <Text style={styles.muted}>{item.from} → {String(item.to).toUpperCase()} · {formatSize(item.size)} · {new Date(item.at).toLocaleString()}</Text>
          </View>
          <Pressable onPress={() => onShare(item.uri, item.name)} accessibilityLabel={`Share ${item.name}`} style={styles.iconBtn}>
            <Ionicons name="share-outline" size={22} color={VIOLET} />
          </Pressable>
        </View>
      )} />
  );
}

function ProScreen() {
  const plans = [
    { name: 'Free', price: '$0', points: ['All offline conversions', 'Batch queue + ZIP share', 'History on device', 'OTA updates included'] },
    { name: 'Pro', price: 'Coming soon', points: ['Exact-layout Office → PDF', 'PDF → Word, OCR, background removal', 'Audio/video conversion', 'Priority server engine'] },
    { name: 'Business / API', price: 'Contact Syntax Hive', points: ['Converter API for your app', 'Team workspace', 'Custom formats', 'syntaxhive333@gmail.com'] },
  ];
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Text style={styles.sectionTitle}>ConvertHive Pro</Text>
      <Text style={styles.muted}>Offline tools are free forever. Pro adds the online server engine for exact-layout and AI conversions.</Text>
      {plans.map((p) => (
        <View key={p.name} style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>{p.name}</Text>
            <Text style={styles.price}>{p.price}</Text>
          </View>
          {p.points.map((point) => (
            <View key={point} style={styles.rowGap}>
              <Ionicons name="checkmark-circle" size={18} color={GREEN} />
              <Text style={styles.bodyText}>{point}</Text>
            </View>
          ))}
        </View>
      ))}
    </ScrollView>
  );
}

function SettingsScreen({ online }) {
  const info = updateInfo();
  const [status, setStatus] = useState('');
  const [phase, setPhase] = useState('idle');

  const check = async () => {
    setPhase('checking'); setStatus('Checking for updates…');
    const r = await checkForUpdate(online);
    setStatus(r.message);
    setPhase(r.status === 'available' ? 'available' : 'idle');
  };
  const download = async () => {
    setPhase('downloading'); setStatus('Downloading update… keep the app open.');
    try {
      await downloadUpdate();
      setPhase('ready');
      setStatus('Update downloaded. Restart the app to install it.');
    } catch (e) {
      setPhase('available');
      setStatus(`Download failed: ${e.message || e}`);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Text style={styles.sectionTitle}>Settings</Text>

      <View style={styles.card}>
        <View style={styles.rowGap}>
          <Ionicons name="cloud-download-outline" size={22} color={VIOLET} />
          <Text style={styles.cardTitle}>App updates (OTA)</Text>
        </View>
        <Text style={styles.muted}>
          New versions install over-the-air — no Play Store visit needed for JS/asset updates.
          The app also checks automatically on launch.
        </Text>
        <InfoRow label="App version" value={info.appVersion} />
        <InfoRow label="Runtime version" value={String(info.runtimeVersion)} />
        <InfoRow label="Channel" value={info.channel} />
        <InfoRow label="Current update" value={String(info.updateId).slice(0, 28)} />
        <InfoRow label="OTA enabled" value={info.enabled ? 'Yes' : 'In installed build'} />
        {!!status && <Text style={styles.updateStatus}>{status}</Text>}
        {phase !== 'available' && phase !== 'ready' && (
          <Pressable style={[styles.btn, styles.btnPrimary]} onPress={check}
            disabled={phase === 'checking' || phase === 'downloading'} accessibilityRole="button">
            {phase === 'checking' || phase === 'downloading'
              ? <ActivityIndicator color="#fff" />
              : <Text style={styles.btnPrimaryText}>Check for updates</Text>}
          </Pressable>
        )}
        {phase === 'available' && (
          <Pressable style={[styles.btn, styles.btnPrimary]} onPress={download} accessibilityRole="button">
            <Text style={styles.btnPrimaryText}>Download update</Text>
          </Pressable>
        )}
        {phase === 'ready' && (
          <Pressable style={[styles.btn, styles.btnAmber]} onPress={restartToInstall} accessibilityRole="button">
            <Text style={styles.btnAmberText}>Restart to install update</Text>
          </Pressable>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Privacy & offline</Text>
        <Text style={styles.muted}>
          Offline conversions happen entirely on your phone — files are never uploaded.
          Results are saved in the app folder and listed in History. Only Pro server-engine
          tools (clearly labelled ONLINE PRO) use the internet.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>About</Text>
        <Text style={styles.muted}>
          ConvertHive by Syntax Hive — universal document & file converter.
          Web: converthive-web.vercel.app · syntaxhive.site · syntaxhive333@gmail.com
        </Text>
      </View>
    </ScrollView>
  );
}

function InfoRow({ label, value }) {
  return (
    <View style={styles.rowBetween}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: BG },
  header: {
    backgroundColor: VIOLET_DARK, paddingTop: 52, paddingBottom: 16, paddingHorizontal: 18,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
  },
  brand: { color: '#fff', fontSize: 24, fontWeight: '800' },
  brandSub: { color: '#C4B5FD', fontSize: 12, marginTop: 2 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  badgeOnline: { backgroundColor: GREEN },
  badgeOffline: { backgroundColor: '#B45309' },
  badgeText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  updateBanner: {
    backgroundColor: '#FDE68A', flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 16, paddingVertical: 10,
  },
  updateBannerText: { color: VIOLET_DARK, fontWeight: '700' },
  screen: { padding: 16, gap: 14 },
  hero: { backgroundColor: VIOLET, borderRadius: 20, padding: 22, gap: 12 },
  heroTitle: { color: '#fff', fontSize: 30, fontWeight: '800', lineHeight: 36 },
  heroSub: { color: '#EDE9FE', fontSize: 15, lineHeight: 21 },
  heroBtn: {
    backgroundColor: AMBER, borderRadius: 14, paddingVertical: 15,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  heroBtnText: { color: VIOLET_DARK, fontWeight: '800', fontSize: 16 },
  heroBtnGhost: {
    borderColor: 'rgba(255,255,255,0.6)', borderWidth: 1, borderRadius: 14, paddingVertical: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  heroBtnGhostText: { color: '#fff', fontWeight: '700' },
  heroLink: { color: '#FDE68A', fontWeight: '700', textAlign: 'center' },
  card: { backgroundColor: CARD, borderRadius: 16, padding: 16, gap: 10, borderWidth: 1, borderColor: '#E9E4FF' },
  cardTitle: { fontSize: 17, fontWeight: '800', color: INK },
  sectionTitle: { fontSize: 20, fontWeight: '800', color: INK },
  muted: { color: MUTED, fontSize: 14, lineHeight: 20 },
  bodyText: { color: INK, fontSize: 14, flex: 1 },
  label: { color: MUTED, fontSize: 12, fontWeight: '700', textTransform: 'uppercase' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  toolRow: {
    backgroundColor: CARD, borderRadius: 14, padding: 14, flexDirection: 'row',
    alignItems: 'center', gap: 10, borderWidth: 1, borderColor: '#E9E4FF',
  },
  toolName: { fontSize: 16, fontWeight: '700', color: INK },
  offlinePill: { backgroundColor: '#D1FAE5', color: '#065F46', fontWeight: '800', fontSize: 11, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, overflow: 'hidden' },
  onlinePill: { backgroundColor: '#FEF3C7', color: '#92400E', fontWeight: '800', fontSize: 11, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, overflow: 'hidden' },
  tabBar: {
    flexDirection: 'row', backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#E9E4FF',
    paddingTop: 8, paddingBottom: 18,
  },
  tabItem: { flex: 1, alignItems: 'center', gap: 2 },
  tabLabel: { fontSize: 11, color: MUTED },
  modalRoot: { flex: 1, backgroundColor: BG, padding: 16, paddingTop: 52 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  modalTitle: { fontSize: 26, fontWeight: '800', color: INK },
  modalActions: { flexDirection: 'row', gap: 10, paddingVertical: 10, flexWrap: 'wrap' },
  iconBtn: { padding: 6 },
  fileName: { fontSize: 16, fontWeight: '700', color: INK },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderColor: '#DDD6FE', backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  chipSmall: { borderWidth: 1, borderColor: '#DDD6FE', backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  chipActive: { backgroundColor: VIOLET, borderColor: VIOLET },
  chipText: { color: VIOLET_DARK, fontWeight: '700', fontSize: 13 },
  chipTextActive: { color: '#fff' },
  input: {
    backgroundColor: '#fff', borderWidth: 1, borderColor: '#DDD6FE', borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: INK,
  },
  btn: { borderRadius: 14, paddingVertical: 14, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
  btnPrimary: { backgroundColor: VIOLET },
  btnPrimaryText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  btnGhost: { borderWidth: 1, borderColor: VIOLET, backgroundColor: '#fff' },
  btnGhostText: { color: VIOLET, fontWeight: '800' },
  btnAmber: { backgroundColor: AMBER },
  btnAmberText: { color: VIOLET_DARK, fontWeight: '800' },
  error: { color: '#B91C1C', fontSize: 14, lineHeight: 20 },
  success: { color: GREEN, fontWeight: '700', fontSize: 14 },
  onlineNote: { color: '#92400E', backgroundColor: '#FEF3C7', borderRadius: 10, padding: 10, fontSize: 14, lineHeight: 20 },
  price: { color: VIOLET, fontWeight: '800' },
  clearText: { color: '#B91C1C', fontWeight: '700' },
  infoValue: { color: INK, fontWeight: '600', fontSize: 13 },
  updateStatus: { color: VIOLET_DARK, backgroundColor: '#EDE9FE', borderRadius: 10, padding: 10, fontSize: 14, lineHeight: 20 },
});
