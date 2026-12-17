import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Animated, Easing, Image, Pressable, ScrollView,
  Linking, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import * as Network from 'expo-network';
import * as FileSystem from 'expo-file-system/legacy';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';

import { CATALOGUE, OUTPUTS, OUTPUT_LABELS, SERVER_ONLY_EXTS } from './lib/catalogue';
import { convertFile, mergePdfFiles, zipResults, requestOnlinePro, extOf, formatSize } from './lib/engine';
import { updateInfo, checkForUpdate, downloadUpdate, restartToInstall, launchUpdateCheck } from './lib/updates';
import tools from './lib/tools';
import { encodeQr } from './lib/qr';
import {
  runPdfTool, readFormFields, readPdfPageCount, imagePreset, imageCompressToTarget,
  imageFlipRotate, imageFaviconPack, imageCollagePdf, saveQr, saveText,
} from './lib/toolEngine';

// Approved ConvertHive design tokens (same as iOS web app)
const BG = '#F4F5F8';
const SURFACE = '#FFFFFF';
const SURFACE2 = '#ECEEF4';
const INK = '#12141D';
const MUTED = '#5B6172';
const LINE = '#E2E5EE';
const BRAND = '#5B3DF0';
const BRAND_SOFT = '#EFEAFF';
const AMBER = '#FFB020';
const AMBER_SOFT = '#FFF3DA';
const GREEN = '#0E9F6E';
const GREEN_SOFT = '#E2F6EC';
const RED = '#E5484D';

const FMT = {
  pdf: '#E5484D', docx: '#2B579A', doc: '#2B579A', xlsx: '#217346', xls: '#217346',
  csv: '#0E9F6E', pptx: '#D24726', ppt: '#D24726', jpg: '#E8871E', jpeg: '#E8871E',
  png: '#7C4DFF', webp: '#00A4A6', gif: '#C2185B', svg: '#FFB020', heic: '#3C4154',
  txt: '#5B6172', md: '#3C4154', html: '#E34C26', json: '#B58900', xml: '#0060AC',
  zip: '#8A6D00', odt: '#3465A4', bmp: '#5B6172', ocr: '#5B3DF0', image: '#E8871E',
  scan: '#5B3DF0',
};
const fmtColor = (f) => FMT[String(f).toLowerCase()] || '#5B6172';

// Same 8 popular conversions, order, titles and subtitles as web + iOS.
// Slot 7 is Compress PDF instead of PDF to Image: Android has no on-device
// PDF renderer in the OTA-safe JS bundle, so PDF→JPG cannot run here.
const POPULAR = [
  ['DOCX', 'PDF', 'Word to PDF', 'Perfect layout, every time'],
  ['PDF', 'DOCX', 'PDF to Word', 'Edit any PDF like a doc'],
  ['HEIC', 'JPG', 'HEIC to JPG', 'iPhone photos, anywhere'],
  ['JPG', 'PDF', 'Image to PDF', 'Photos into one document'],
  ['XLSX', 'PDF', 'Excel to PDF', 'Sheets that print cleanly'],
  ['PPTX', 'PDF', 'PowerPoint to PDF', 'Slides anyone can open'],
  ['PDF', 'Compress', 'Compress PDF', 'Smaller PDF, same pages'],
  ['PNG', 'WEBP', 'PNG to WebP', 'Smaller images for web'],
];

const CATEGORY_CARDS = [
  ['DOC', 'Documents', 'Word, PDF, ODT, RTF, TXT, Markdown, HTML', '14 tools'],
  ['PDF', 'PDF tools', 'Merge, split, compress, sign, watermark, forms', '16 tools'],
  ['JPG', 'Images', 'Resize presets, compress to KB, favicon, collage', '15 tools'],
  ['XLSX', 'Excel & data', 'XLSX, CSV, JSON, XML, YAML', '8 tools'],
  ['PPTX', 'Presentations', 'PowerPoint to PDF & images', '4 tools'],
  ['OCR', 'AI & OCR', 'Scan to Word, translate, summarise', 'Soon'],
  ['QR', 'Utilities', 'QR code, units, currency, password, colour', '8 tools'],
];

const HISTORY_KEY = 'converthive-history-v1';
const PROFILE_KEY = 'converthive-profile-v1';
const SETTINGS_KEY = 'converthive-settings-v1';
const QUALITY = { smaller: 0.65, balanced: 0.85, best: 0.98 };

function Logo({ size = 38 }) {
  return (
    <Image
      source={require('./assets/icon.png')}
      style={{ width: size, height: size, borderRadius: size * 0.24 }}
      accessibilityLabel="ConvertHive logo"
    />
  );
}

function Badge({ children }) {
  return (
    <View style={[styles.badge, { backgroundColor: fmtColor(children) }]}>
      <Text style={styles.badgeText}>{String(children).toUpperCase()}</Text>
    </View>
  );
}

function Avatar() {
  return (
    <View style={styles.avatar}>
      <Text style={styles.avatarText}>SH</Text>
    </View>
  );
}

function Header({ eyebrow, title, right }) {
  return (
    <View style={styles.header}>
      <View style={{ flex: 1 }}>
        <Text style={styles.eyebrow}>{eyebrow}</Text>
        <Text style={styles.title}>{title}</Text>
      </View>
      {right || <Avatar />}
    </View>
  );
}

// Pressable with design press-scale animation
function Press({ style, children, ...props }) {
  return (
    <Pressable
      {...props}
      style={({ pressed }) => [style, pressed && { transform: [{ scale: 0.985 }] }]}
    >
      {children}
    </Pressable>
  );
}

export default function App() {
  const [tab, setTab] = useState('home');
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState([]);
  const [history, setHistory] = useState([]);
  const [updateBanner, setUpdateBanner] = useState(false);
  const [splashDone, setSplashDone] = useState(false);
  const [tool, setTool] = useState(null);
  const [profile, setProfile] = useState({ name: '', email: '' });
  const [phase, setPhase] = useState('idle'); // idle | converting | done
  const [progress, setProgress] = useState(0);
  const [mergeMode, setMergeMode] = useState(false);
  const [quality, setQuality] = useState('balanced');
  const [error, setError] = useState('');
  const idRef = useRef(1);
  const historyRef = useRef([]);
  historyRef.current = history;
  const screenAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    screenAnim.setValue(0);
    Animated.timing(screenAnim, {
      toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    }).start();
  }, [tab, screenAnim]);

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
    AsyncStorage.getItem(SETTINGS_KEY).then((raw) => {
      if (raw) { try { const v = JSON.parse(raw); if (v.quality) setQuality(v.quality); } catch (e) {} }
    });
    AsyncStorage.getItem(PROFILE_KEY).then((raw) => {
      if (raw) { try { setProfile(JSON.parse(raw)); } catch (e) {} }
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

  const addFiles = useCallback((assets, preferredTo) => {
    const items = assets.map((a) => {
      const ext = extOf(a.name);
      const outputs = OUTPUTS[ext] || [];
      const wanted = preferredTo ? String(preferredTo).toLowerCase() : null;
      return {
        id: idRef.current++,
        uri: a.uri, name: a.name, size: a.size || a.fileSize || 0,
        to: (wanted && outputs.includes(wanted)) ? wanted : (outputs[0] || null),
        status: outputs.length ? 'ready' : 'unsupported',
        result: null, error: null,
        quality: 0.9, maxWidth: 0, rotate: 0, pageRange: '1',
      };
    });
    setQueue((q) => [...q, ...items]);
    setPhase('idle');
    setError('');
    setTab('convert');
  }, []);

  const pickDocuments = useCallback(async (preferredTo) => {
    const res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    if (!res.canceled && res.assets?.length) addFiles(res.assets, preferredTo);
  }, [addFiles]);

  const pickImages = useCallback(async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { Alert.alert('Permission needed', 'Allow photo access to pick images, or use Choose files instead.'); return; }
    const res = await ImagePicker.launchImageLibraryAsync({ allowsMultipleSelection: true, quality: 1 });
    if (!res.canceled && res.assets?.length) {
      addFiles(res.assets.map((a) => ({
        uri: a.uri,
        name: a.fileName || `photo-${Date.now()}.${(a.mimeType || 'image/jpeg').split('/')[1] || 'jpg'}`,
        size: a.fileSize || 0,
      })));
    }
  }, [addFiles]);

  const cameraScan = useCallback(async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) { Alert.alert('Permission needed', 'Allow camera access to scan, or pick a photo instead.'); return; }
    const res = await ImagePicker.launchCameraAsync({ quality: 1 });
    if (!res.canceled && res.assets?.length) {
      addFiles(res.assets.map((a) => ({
        uri: a.uri,
        name: a.fileName || `scan-${Date.now()}.jpg`,
        size: a.fileSize || 0,
      })));
    }
  }, [addFiles]);

  const updateItem = (id, patch) => setQueue((q) => q.map((i) => (i.id === id ? { ...i, ...patch } : i)));

  const convertOne = useCallback(async (item, qualityValue) => {
    if (!item.to) {
      const r = await requestOnlinePro(item, null, online);
      updateItem(item.id, { status: 'error', error: r.message });
      return null;
    }
    updateItem(item.id, { status: 'working', error: null });
    try {
      const result = await convertFile(item, item.to, {
        quality: qualityValue !== undefined ? qualityValue : item.quality,
        maxWidth: item.maxWidth, rotate: item.rotate, pageRange: item.pageRange,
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

  const pdfItems = queue.filter((i) => extOf(i.name) === 'pdf');
  const doneResults = queue.filter((i) => i.status === 'done' && i.result).map((i) => i.result);

  const convertAll = useCallback(async () => {
    if (!queue.length) { pickDocuments(); return; }
    setPhase('converting');
    setProgress(0);
    setError('');
    const timer = setInterval(() => {
      setProgress((p) => Math.min(p + Math.random() * 14, 92));
    }, 220);
    let anyDone = false;
    try {
      if (mergeMode && pdfItems.length > 1 && pdfItems.length === queue.length) {
        const merged = await mergePdfFiles(pdfItems);
        addHistory({
          id: `${Date.now()}-merge`, name: merged.name, uri: merged.uri, size: merged.size,
          from: `${pdfItems.length} PDFs`, to: 'merge', at: new Date().toISOString(),
        });
        setQueue((q) => q.map((i, idx) => (idx === 0 ? { ...i, status: 'done', result: merged } : i)));
        anyDone = true;
      } else {
        for (const item of queue) {
          if (item.status === 'ready' || item.status === 'error' || item.status === 'unsupported' || item.status === 'done') {
            const r = await convertOne(item, QUALITY[quality]);
            if (r) anyDone = true;
          }
        }
      }
    } catch (e) {
      setError(e.message || 'Conversion failed.');
    } finally {
      clearInterval(timer);
      setProgress(100);
      setTimeout(() => setPhase(anyDone ? 'done' : 'idle'), 350);
    }
  }, [queue, mergeMode, pdfItems, quality, convertOne, addHistory, pickDocuments]);

  const shareFile = useCallback(async (uri, name) => {
    const MIME = {
      pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
      txt: 'text/plain', md: 'text/markdown', html: 'text/html', csv: 'text/csv',
      json: 'application/json', xml: 'application/xml', yaml: 'application/yaml', zip: 'application/zip',
    };
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, { dialogTitle: `Share ${name}`, mimeType: MIME[extOf(name)] });
    } else {
      Alert.alert('Saved', `Saved in the app folder:\n${name}`);
    }
  }, []);

  const shareAllZip = useCallback(async () => {
    if (!doneResults.length) return;
    if (doneResults.length === 1) { shareFile(doneResults[0].uri, doneResults[0].name); return; }
    const z = await zipResults(doneResults);
    shareFile(z.uri, z.name);
  }, [doneResults, shareFile]);

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  }, []);

  const todayCount = useMemo(() => {
    const today = new Date().toDateString();
    return history.filter((h) => new Date(h.at).toDateString() === today).length;
  }, [history]);

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      {updateBanner && (
        <Pressable style={styles.updateBanner} onPress={() => { setUpdateBanner(false); setTab('pro'); }} accessibilityRole="button">
          <Ionicons name="download-outline" size={16} color={INK} />
          <Text style={styles.updateBannerText}>Update available — tap to install</Text>
        </Pressable>
      )}

      <Animated.View
        style={{
          flex: 1,
          opacity: screenAnim,
          transform: [{ translateY: screenAnim.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
        }}
      >
        {tab === 'home' && (
          <HomeScreen
            greeting={greeting} online={online} history={history}
            onPick={pickDocuments} onCamera={cameraScan}
            onTools={() => setTab('tools')} onHistory={() => setTab('history')}
          />
        )}
        {tab === 'tools' && !tool && <ToolsScreen onPick={pickDocuments} onOpenTool={setTool} />}
        {tab === 'tools' && tool && (
          <ToolScreen tool={tool} onBack={() => setTool(null)} onShare={shareFile} onHistory={addHistory} />
        )}
        {tab === 'convert' && (
          <ConvertScreen
            queue={queue} phase={phase} progress={progress} error={error}
            mergeMode={mergeMode} setMergeMode={setMergeMode}
            quality={quality} setQuality={(q) => {
              setQuality(q);
              AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify({ quality: q })).catch(() => {});
            }}
            online={online} doneResults={doneResults}
            onBack={() => setTab('home')} onPick={pickDocuments}
            onChange={updateItem}
            onRemove={(id) => setQueue((q) => q.filter((i) => i.id !== id))}
            onConvert={convertAll} onShare={shareFile} onShareAll={shareAllZip}
            onAnother={() => { setQueue([]); setPhase('idle'); setMergeMode(false); pickDocuments(); }}
          />
        )}
        {tab === 'history' && (
          <HistoryScreen history={history} onShare={shareFile} onClear={() => saveHistory([])} />
        )}
        {tab === 'pro' && (
          <ProScreen
            online={online} todayCount={todayCount} profile={profile}
            history={history} onShare={shareFile}
            onSaveProfile={async (next) => {
              setProfile(next);
              try { await AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(next)); } catch (e) {}
            }}
            onImportHistory={(rows) => saveHistory(rows)}
          />
        )}
      </Animated.View>

      <BottomNav tab={tab} setTab={(t) => { setTab(t); if (t !== 'tools') setTool(null); }} />
      {!splashDone && <Splash onDone={() => setSplashDone(true)} />}
    </View>
  );
}

function Splash({ onDone }) {
  const scale = useRef(new Animated.Value(0.6)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const textOpacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.sequence([
      Animated.parallel([
        Animated.spring(scale, { toValue: 1, friction: 5, tension: 90, useNativeDriver: true }),
        Animated.timing(textOpacity, { toValue: 1, duration: 500, delay: 200, useNativeDriver: true }),
      ]),
      Animated.delay(750),
      Animated.timing(opacity, { toValue: 0, duration: 350, useNativeDriver: true }),
    ]).start(() => onDone());
  }, [scale, opacity, textOpacity, onDone]);

  return (
    <Animated.View style={[styles.splash, { opacity }]} pointerEvents="none">
      <Animated.View style={{ transform: [{ scale }] }}>
        <Logo size={104} />
      </Animated.View>
      <Animated.View style={{ opacity: textOpacity, alignItems: 'center' }}>
        <Text style={styles.splashName}>ConvertHive</Text>
        <Text style={styles.splashSub}>BY SYNTAX HIVE</Text>
      </Animated.View>
    </Animated.View>
  );
}

function BottomNav({ tab, setTab }) {
  const item = (key, label, icon) => (
    <Pressable
      key={key}
      style={({ pressed }) => [styles.tabItem, pressed && { transform: [{ scale: 0.94 }] }]}
      onPress={() => setTab(key)}
      accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ selected: tab === key }}
    >
      <Ionicons name={icon} size={24} color={tab === key ? BRAND : MUTED} />
      <Text style={[styles.tabLabel, tab === key && styles.tabLabelActive]}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={styles.tabBar}>
      {item('home', 'Home', 'home-outline')}
      {item('tools', 'Tools', 'grid-outline')}
      <Pressable
        style={({ pressed }) => [styles.centerBtn, pressed && { transform: [{ scale: 0.94 }] }]}
        onPress={() => setTab('convert')}
        accessibilityRole="button" accessibilityLabel="Convert"
        accessibilityState={{ selected: tab === 'convert' }}
      >
        <Ionicons name="swap-horizontal" size={27} color="#fff" />
      </Pressable>
      {item('history', 'History', 'time-outline')}
      {item('pro', 'Pro', 'diamond-outline')}
    </View>
  );
}

function FileRow({ name, sub, right, onPress }) {
  const ext = extOf(name);
  const inner = (
    <>
      <View style={[styles.fileTile, { backgroundColor: fmtColor(ext) }]}>
        <Text style={styles.fileTileText}>{(ext || 'file').toUpperCase().slice(0, 4)}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.fileName} numberOfLines={1}>{name}</Text>
        {!!sub && <Text style={styles.fileSub} numberOfLines={1}>{sub}</Text>}
      </View>
      {right}
    </>
  );
  if (onPress) return <Press style={styles.fileRow} onPress={onPress} accessibilityRole="button">{inner}</Press>;
  return <View style={styles.fileRow}>{inner}</View>;
}

function HomeScreen({ greeting, online, history, onPick, onCamera, onTools, onHistory }) {
  const recent = history.slice(0, 3);
  return (
    <ScrollView contentContainerStyle={styles.screen} showsVerticalScrollIndicator={false}>
      <Header
        eyebrow={`${greeting}${online ? '' : ' · Offline — tools still work'}`}
        title="What are we converting?"
        right={(
          <View style={styles.headerActions}>
            <Pressable
              style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Notifications"
              onPress={() => Alert.alert('Notifications', 'No new notifications')}
            >
              <Ionicons name="notifications-outline" size={20} color={INK} />
              <View style={styles.dot} />
            </Pressable>
            <Avatar />
          </View>
        )}
      />

      <Press style={styles.searchBar} onPress={onTools} accessibilityRole="button" accessibilityLabel="Search tools">
        <Ionicons name="search" size={18} color={MUTED} />
        <Text style={styles.searchPlaceholder}>Search 40+ tools — try “HEIC to JPG”</Text>
      </Press>

      <Press style={styles.dropZone} onPress={() => onPick()} accessibilityRole="button" accessibilityLabel="Choose files to convert">
        <View style={styles.dropIcon}>
          <Ionicons name="cloud-upload-outline" size={28} color="#fff" />
        </View>
        <Text style={styles.dropTitle}>Drop files here, or tap to browse</Text>
        <Text style={styles.dropSub}>Word, PDF, Excel, PowerPoint, images & more</Text>
        <View style={styles.choosePill}><Text style={styles.chooseText}>Choose files</Text></View>
      </Press>
      <View style={styles.sourceChips}>
        <Press style={styles.sourceChip} onPress={() => onPick()} accessibilityRole="button">
          <Text style={styles.sourceChipText}>Google Drive</Text>
        </Press>
        <Press style={styles.sourceChip} onPress={() => onPick()} accessibilityRole="button">
          <Text style={styles.sourceChipText}>Dropbox</Text>
        </Press>
        <Press style={styles.sourceChip} onPress={onCamera} accessibilityRole="button">
          <Text style={styles.sourceChipText}>Camera scan</Text>
        </Press>
      </View>

      <View style={styles.sectionRow}>
        <Text style={styles.sectionTitle}>Popular conversions</Text>
        <Pressable onPress={onTools} accessibilityRole="button"><Text style={styles.seeAll}>See all</Text></Pressable>
      </View>
      <View style={styles.popGrid}>
        {POPULAR.map(([from, to, title, sub]) => (
          <Press key={title} style={styles.popCard} onPress={() => onPick(to === 'Compress' ? 'compress-pdf' : to.toLowerCase())} accessibilityRole="button" accessibilityLabel={`${title} — free`}>
            <View style={styles.popAccent} />
            <View style={styles.popTop}>
              <View style={styles.badgePair}>
                <Badge>{from}</Badge>
                <Text style={styles.badgeArrow}>→</Text>
                <Badge>{to}</Badge>
              </View>
              <View style={styles.pillReady}><Text style={styles.pillReadyText}>Free</Text></View>
            </View>
            <Text style={styles.popTitle}>{title}</Text>
            <Text style={styles.popSub}>{sub}</Text>
            <Text style={styles.popCta}>Convert →</Text>
          </Press>
        ))}
      </View>

      <View style={styles.sectionRow}>
        <Text style={styles.sectionTitle}>Recent files</Text>
        <Pressable onPress={onHistory} accessibilityRole="button"><Text style={styles.seeAll}>History</Text></Pressable>
      </View>
      {recent.length === 0 ? (
        <Text style={styles.empty}>Nothing converted yet — your files will appear here.</Text>
      ) : (
        <View style={styles.list}>
          {recent.map((h, i) => (
            <View key={h.id} style={i > 0 ? styles.rowDivider : null}>
              <FileRow
                name={h.name}
                sub={`${formatSize(h.size)} · ${new Date(h.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}
                right={<View style={styles.pillReady}><Text style={styles.pillReadyText}>Ready</Text></View>}
              />
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

function ToolsScreen({ onPick, onOpenTool }) {
  const [query, setQuery] = useState('');
  const tools = useMemo(() => CATALOGUE.filter((t) =>
    `${t.from} ${t.to} ${t.note} ${t.category}`.toLowerCase().includes(query.trim().toLowerCase())
  ), [query]);
  return (
    <ScrollView contentContainerStyle={styles.screen} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      <Header eyebrow="Every tool, one place" title="All tools" />
      <View style={styles.searchInputWrap}>
        <Ionicons name="search" size={18} color={MUTED} />
        <TextInput
          style={styles.searchInput} value={query} onChangeText={setQuery}
          placeholder="Search tools & formats…" placeholderTextColor={MUTED}
          accessibilityLabel="Search tools"
        />
        {!!query && (
          <Pressable onPress={() => setQuery('')} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={19} color={MUTED} />
          </Pressable>
        )}
      </View>

      {!query && CATEGORY_CARDS.map(([tag, name, sub, count]) => (
        <Press
          key={name} style={styles.catCard} accessibilityRole="button" accessibilityLabel={name}
          onPress={() => setQuery(name === 'AI & OCR' ? 'OCR' : name === 'Presentations' ? 'PPTX' : name === 'Utilities' ? 'Utilities' : name === 'PDF tools' ? 'PDF Tools' : name === 'Excel & data' ? 'Excel & Data' : name.split(' ')[0])}
        >
          <View style={[styles.fileTile, { backgroundColor: fmtColor(tag) }]}>
            <Text style={styles.fileTileText}>{tag}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.fileName}>{name}</Text>
            <Text style={styles.fileSub} numberOfLines={1}>{sub}</Text>
          </View>
          <Text style={styles.count}>{count}</Text>
        </Press>
      ))}

      {!!query && (
        <View style={styles.list}>
          {tools.map((t, i) => (
            <View key={`${t.from}-${t.to}-${i}`} style={i > 0 ? styles.rowDivider : null}>
              <Press style={styles.fileRow} onPress={() => (t.tool ? onOpenTool(t.tool) : onPick(t.status === 'offline'
                  ? ({ compress: 'compress-pdf', split: 'split-zip', rotate: 'rotate-pdf', 'extract pages': 'extract-pdf', info: 'info-txt', merge: undefined }[t.to.toLowerCase()] ?? t.to.toLowerCase())
                  : undefined))} accessibilityRole="button"
                accessibilityLabel={`${t.from} to ${t.to}`}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={styles.badgePair}>
                    <Badge>{t.from}</Badge>
                    <Text style={styles.badgeArrow}>→</Text>
                    <Badge>{t.to}</Badge>
                  </View>
                  <Text style={styles.fileSub} numberOfLines={1}>{t.note}</Text>
                </View>
                {t.status === 'offline'
                  ? <View style={styles.pillReady}><Text style={styles.pillReadyText}>Free</Text></View>
                  : <View style={styles.pillPro}><Text style={styles.pillProText}>Coming soon</Text></View>}
              </Press>
            </View>
          ))}
          {tools.length === 0 && <Text style={styles.empty}>No tools match “{query}”.</Text>}
        </View>
      )}
    </ScrollView>
  );
}

function ProgressRing({ progress }) {
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(spin, { toValue: 1, duration: 1400, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [spin]);
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  return (
    <View style={styles.ringWrap}>
      <View style={styles.ringTrack} />
      <Animated.View style={[styles.ringArc, { transform: [{ rotate }] }]} />
      <Text style={styles.percent}>{Math.round(progress)}%</Text>
    </View>
  );
}

function SuccessCheck() {
  const scale = useRef(new Animated.Value(0.6)).current;
  useEffect(() => {
    Animated.spring(scale, { toValue: 1, friction: 4.5, tension: 110, useNativeDriver: true }).start();
  }, [scale]);
  return (
    <Animated.View style={[styles.checkCircle, { transform: [{ scale }] }]}>
      <Ionicons name="checkmark" size={40} color={GREEN} />
    </Animated.View>
  );
}

function ConvertScreen(props) {
  const {
    queue, phase, progress, error, mergeMode, setMergeMode, quality, setQuality,
    online, doneResults, onBack, onPick, onChange, onRemove, onConvert,
    onShare, onShareAll, onAnother,
  } = props;
  const first = queue[0];
  const firstTarget = mergeMode ? 'merged PDF'
    : first?.to ? (OUTPUT_LABELS[first.to] || first.to.toUpperCase()) : 'PDF';
  const title = first ? `${extOf(first.name).toUpperCase() || 'FILE'} to ${firstTarget}` : 'Convert';
  const allPdf = queue.length > 1 && queue.every((i) => extOf(i.name) === 'pdf');

  return (
    <ScrollView contentContainerStyle={styles.screen} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      <View style={styles.convertHead}>
        <Pressable style={styles.iconBtn} onPress={onBack} accessibilityRole="button" accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={21} color={INK} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.convertTitle} numberOfLines={1}>{title}</Text>
          <Text style={styles.convertSub}>Keeps fonts, layout & images exactly</Text>
        </View>
        <View style={[styles.netBadge, { backgroundColor: online ? GREEN_SOFT : AMBER_SOFT }]}>
          <Text style={[styles.netBadgeText, { color: online ? GREEN : '#9A6A00' }]}>{online ? 'Online' : 'Offline'}</Text>
        </View>
      </View>

      {phase === 'converting' && (
        <View style={styles.progressWrap}>
          <ProgressRing progress={progress} />
          <Text style={styles.progressLabel}>{progress < 45 ? 'Preparing…' : 'Converting your file'}</Text>
          <Text style={styles.mutedCenter}>Usually done in under 10 seconds. You can keep using the app.</Text>
        </View>
      )}

      {phase === 'done' && (
        <View>
          <SuccessCheck />
          <Text style={styles.doneTitle}>Your file is ready</Text>
          <Text style={styles.mutedCenter}>Converted on your device · private by design</Text>
          <View style={[styles.list, { marginTop: 18 }]}>
            {doneResults.map((r, i) => (
              <View key={`${r.name}-${i}`} style={i > 0 ? styles.rowDivider : null}>
                <FileRow
                  name={r.name} sub={formatSize(r.size)}
                  right={<View style={styles.pillReady}><Text style={styles.pillReadyText}>Ready</Text></View>}
                />
              </View>
            ))}
          </View>
          <Press style={styles.primaryBtn} onPress={onShareAll} accessibilityRole="button">
            <Text style={styles.primaryBtnText}>Download file{doneResults.length > 1 ? 's (ZIP)' : ''}</Text>
          </Press>
          <View style={styles.twoBtns}>
            <Press style={styles.ghostBtn} accessibilityRole="button"
              onPress={() => doneResults[0] && onShare(doneResults[0].uri, doneResults[0].name)}>
              <Text style={styles.ghostBtnText}>Share</Text>
            </Press>
            <Press style={styles.ghostBtn} accessibilityRole="button"
              onPress={() => doneResults[0] && onShare(doneResults[0].uri, doneResults[0].name)}>
              <Text style={styles.ghostBtnText}>Save to Files</Text>
            </Press>
          </View>
          <Pressable style={styles.textBtn} onPress={onAnother} accessibilityRole="button">
            <Text style={styles.textBtnText}>Convert another file</Text>
          </Pressable>
        </View>
      )}

      {phase === 'idle' && (
        <>
          <Text style={styles.step}>1 · Your file</Text>
          {queue.length === 0 ? (
            <Press style={styles.dropZone} onPress={() => onPick()} accessibilityRole="button" accessibilityLabel="Choose a file to convert">
              <View style={styles.dropIcon}>
                <Ionicons name="cloud-upload-outline" size={28} color="#fff" />
              </View>
              <Text style={styles.dropTitle}>Choose a file to convert</Text>
              <Text style={styles.dropSub}>Word, PDF, Excel, images & more</Text>
              <View style={styles.choosePill}><Text style={styles.chooseText}>Choose files</Text></View>
            </Press>
          ) : (
            <View style={styles.list}>
              {queue.map((item, i) => (
                <View key={item.id} style={i > 0 ? styles.rowDivider : null}>
                  <FileRow
                    name={item.name}
                    sub={`${formatSize(item.size)} · detected automatically${SERVER_ONLY_EXTS.includes(extOf(item.name)) ? ' · coming soon' : ' · free'}`}
                    right={(
                      <Pressable style={styles.removeBtn} onPress={() => onRemove(item.id)}
                        accessibilityRole="button" accessibilityLabel={`Remove ${item.name}`}>
                        <Ionicons name="close" size={17} color={MUTED} />
                      </Pressable>
                    )}
                  />
                  {!!item.error && <Text style={styles.itemError}>{item.error}</Text>}
                </View>
              ))}
            </View>
          )}

          {queue.length > 0 && (
            <>
              <Press style={[styles.ghostBtn, { marginTop: 12 }]} onPress={() => onPick()} accessibilityRole="button">
                <Text style={styles.ghostBtnText}>Add more files</Text>
              </Press>

              <Text style={styles.step}>2 · Convert to</Text>
              {queue.map((item) => {
                const outputs = OUTPUTS[extOf(item.name)] || [];
                if (!outputs.length) {
                  return (
                    <Text key={item.id} style={styles.onlineNote}>
                      {item.name}: this format cannot be converted on-device yet (coming soon). Every available tool is free.
                    </Text>
                  );
                }
                const isImage = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'heic', 'heif'].includes(extOf(item.name));
                return (
                  <View key={item.id} style={{ marginBottom: 12 }}>
                    {queue.length > 1 && <Text style={styles.queueFileLabel} numberOfLines={1}>{item.name}</Text>}
                    <View style={styles.formatChips}>
                      {outputs.map((o) => {
                        const selected = item.to === o && !mergeMode;
                        return (
                          <Press
                            key={o}
                            style={[styles.formatChip, selected && styles.formatChipSelected]}
                            accessibilityRole="button" accessibilityState={{ selected }}
                            onPress={() => { setMergeMode(false); onChange(item.id, { to: o, status: 'ready', result: null, error: null }); }}
                          >
                            <Badge>{OUTPUT_LABELS[o] && o.includes('-') ? o.split('-')[0] : o}</Badge>
                            <Text style={[styles.formatChipText, selected && { color: BRAND }]}>
                              {OUTPUT_LABELS[o] || o.toUpperCase()}
                            </Text>
                          </Press>
                        );
                      })}
                    </View>
                    {isImage && item.to !== 'pdf' && (
                      <View style={[styles.formatChips, { marginTop: 8 }]}>
                        {[0, 800, 1280, 1920].map((w) => (
                          <Press key={w} style={[styles.smallChip, item.maxWidth === w && styles.smallChipSelected]}
                            accessibilityRole="button"
                            onPress={() => onChange(item.id, { maxWidth: w })}>
                            <Text style={[styles.smallChipText, item.maxWidth === w && { color: BRAND }]}>{w ? `${w}px` : 'Full size'}</Text>
                          </Press>
                        ))}
                        <Press style={styles.smallChip} accessibilityRole="button"
                          onPress={() => onChange(item.id, { rotate: (item.rotate + 90) % 360 })}>
                          <Text style={styles.smallChipText}>Rotate {item.rotate}°</Text>
                        </Press>
                      </View>
                    )}
                    {item.to === 'extract-pdf' && (
                      <TextInput
                        style={[styles.searchInputWrap, styles.pageRangeInput]} value={item.pageRange}
                        onChangeText={(v) => onChange(item.id, { pageRange: v })}
                        placeholder="Pages e.g. 1-3,5" placeholderTextColor={MUTED}
                        accessibilityLabel="Page range"
                      />
                    )}
                  </View>
                );
              })}
              {allPdf && (
                <Press
                  style={[styles.formatChip, mergeMode && styles.formatChipSelected]}
                  accessibilityRole="button" accessibilityState={{ selected: mergeMode }}
                  onPress={() => setMergeMode(!mergeMode)}
                >
                  <Badge>PDF</Badge>
                  <Text style={[styles.formatChipText, mergeMode && { color: BRAND }]}>Merge into one PDF</Text>
                </Press>
              )}

              <Text style={styles.step}>3 · Quality</Text>
              <View style={styles.segmented}>
                {[['smaller', 'Smaller file'], ['balanced', 'Balanced'], ['best', 'Best quality']].map(([v, label]) => (
                  <Pressable
                    key={v} style={[styles.segment, quality === v && styles.segmentSelected]}
                    onPress={() => setQuality(v)} accessibilityRole="button"
                    accessibilityState={{ selected: quality === v }}
                  >
                    <Text style={[styles.segmentText, quality === v && styles.segmentTextSelected]}>{label}</Text>
                  </Pressable>
                ))}
              </View>

              {!!error && <Text style={styles.errorBox}>{error}</Text>}
              <Press style={styles.primaryBtn} onPress={onConvert} accessibilityRole="button">
                <Text style={styles.primaryBtnText}>Convert to {firstTarget}</Text>
              </Press>
              <View style={styles.privacyRow}>
                <Ionicons name="lock-closed-outline" size={13} color={MUTED} />
                <Text style={styles.privacyText}>
                  Private by design — conversion runs on your phone, your file is never uploaded.
                </Text>
              </View>
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}

function HistoryScreen({ history, onShare, onClear }) {
  const today = new Date().toDateString();
  const groups = [
    ['Today', history.filter((h) => new Date(h.at).toDateString() === today)],
    ['Earlier', history.filter((h) => new Date(h.at).toDateString() !== today)],
  ];
  return (
    <ScrollView contentContainerStyle={styles.screen} showsVerticalScrollIndicator={false}>
      <Header
        eyebrow="Saved on this device" title="History"
        right={history.length ? (
          <Pressable style={styles.iconBtn} onPress={onClear} accessibilityRole="button" accessibilityLabel="Clear history">
            <Ionicons name="trash-outline" size={19} color={INK} />
          </Pressable>
        ) : <Avatar />}
      />
      {history.length === 0 ? (
        <Text style={styles.empty}>No conversions yet. Convert a file and it will appear here.</Text>
      ) : (
        <>
          {groups.map(([label, rows]) => rows.length > 0 && (
            <View key={label}>
              <Text style={styles.step}>{label}</Text>
              <View style={styles.list}>
                {rows.map((h, i) => (
                  <View key={h.id} style={i > 0 ? styles.rowDivider : null}>
                    <FileRow
                      name={h.name}
                      sub={`${formatSize(h.size)} · ${new Date(h.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`}
                      right={(
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <View style={styles.pillReady}><Text style={styles.pillReadyText}>Ready</Text></View>
                          <Pressable onPress={() => onShare(h.uri, h.name)}
                            accessibilityRole="button" accessibilityLabel={`Share ${h.name}`} style={{ padding: 4 }}>
                            <Ionicons name="share-outline" size={20} color={BRAND} />
                          </Pressable>
                        </View>
                      )}
                    />
                  </View>
                ))}
              </View>
            </View>
          ))}
          <Text style={styles.note}>
            Nothing here leaves your phone. History is stored only on this device, and every conversion is free.
          </Text>
        </>
      )}
    </ScrollView>
  );
}

function ProScreen({ online, todayCount, profile, history, onShare, onSaveProfile, onImportHistory }) {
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
    <ScrollView contentContainerStyle={styles.screen} showsVerticalScrollIndicator={false}>
      <Header eyebrow="Your plan" title="All tools free" />

      <View style={styles.usageCard}>
        <Text style={styles.usageTitle}>Today's usage</Text>
        <Text style={styles.usageSub}>
          {todayCount} conversion{todayCount === 1 ? '' : 's'} today · unlimited & free
        </Text>
        <View style={styles.meter}>
          <View style={[styles.meterFill, { width: `${Math.max(Math.min(todayCount * 20, 100), 3)}%` }]} />
        </View>
      </View>

      <View style={styles.proCard}>
        <View style={styles.proGlow} />
        <Text style={styles.proEyebrow}>ConvertHive — everything free</Text>
        <Text style={styles.price}>$0 <Text style={styles.pricePer}>/ forever</Text></Text>
        <Text style={styles.proSub}>Every feature and conversion, free for every user.</Text>
        {[
          'Unlimited conversions, batch queue + ZIP',
          'Word, PDF, PowerPoint, Excel, images & data',
          'Works offline — files never leave your phone',
          'No ads · no account · all devices',
        ].map((point) => (
          <View key={point} style={styles.proPoint}>
            <Ionicons name="checkmark" size={17} color={AMBER} />
            <Text style={styles.proPointText}>{point}</Text>
          </View>
        ))}
        <Press
          style={styles.amberBtn} accessibilityRole="button"
          onPress={() => Alert.alert('ConvertHive', 'All features are already unlocked and free. Enjoy!')}
        >
          <Text style={styles.amberBtnText}>All features unlocked</Text>
        </Press>
        <Text style={styles.proFoot}>Free forever · No card · No account</Text>
      </View>


      <ProfileCard
        profile={profile} history={history} onShare={onShare}
        onSaveProfile={onSaveProfile} onImportHistory={onImportHistory}
      />

      <View style={[styles.usageCard, { marginTop: 4 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="code-slash-outline" size={21} color={BRAND} />
          <Text style={styles.usageTitle}>Developer API</Text>
        </View>
        <Text style={styles.usageSub}>
          Convert files from your own app or website with the ConvertHive API.
          Keys and docs live on the web — everything in this app stays free.
        </Text>
        <Press style={styles.ghostBtn} accessibilityRole="button"
          onPress={() => Linking.openURL('https://converthive-web.vercel.app')}>
          <Text style={styles.ghostBtnText}>Open API docs on the web</Text>
        </Press>
        <Text style={[styles.fileSub, { marginTop: 10 }]}>
          Exact-layout Office conversion and cloud sync need our server engine and are
          coming soon — nothing in this app is faked or paywalled meanwhile.
        </Text>
      </View>

      <View style={styles.brandRow}>
        <Logo size={34} />
        <View>
          <Text style={styles.brandName}>ConvertHive</Text>
          <Text style={styles.brandSub}>BY SYNTAX HIVE</Text>
        </View>
      </View>

      <View style={[styles.usageCard, { marginTop: 18 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="cloud-download-outline" size={21} color={BRAND} />
          <Text style={styles.usageTitle}>App updates (OTA)</Text>
        </View>
        <Text style={styles.usageSub}>
          New versions install over-the-air — no Play Store visit needed. The app also checks automatically on launch.
        </Text>
        <InfoRow label="App version" value={info.appVersion} />
        <InfoRow label="Runtime version" value={String(info.runtimeVersion)} />
        <InfoRow label="Channel" value={info.channel} />
        <InfoRow label="Current update" value={String(info.updateId).slice(0, 28)} />
        <InfoRow label="OTA enabled" value={info.enabled ? 'Yes' : 'In installed build'} />
        {!!status && <Text style={styles.updateStatus}>{status}</Text>}
        {phase !== 'available' && phase !== 'ready' && (
          <Press style={styles.primaryBtn} onPress={check}
            disabled={phase === 'checking' || phase === 'downloading'} accessibilityRole="button">
            {phase === 'checking' || phase === 'downloading'
              ? <ActivityIndicator color="#fff" />
              : <Text style={styles.primaryBtnText}>Check for updates</Text>}
          </Press>
        )}
        {phase === 'available' && (
          <Press style={styles.primaryBtn} onPress={download} accessibilityRole="button">
            <Text style={styles.primaryBtnText}>Download update</Text>
          </Press>
        )}
        {phase === 'ready' && (
          <Press style={styles.amberBtn} onPress={restartToInstall} accessibilityRole="button">
            <Text style={styles.amberBtnText}>Restart to install update</Text>
          </Press>
        )}
      </View>

      <Text style={styles.note}>
        Privacy: conversions run on your phone and never upload your files. A few formats
        (video, OCR, SVG) are coming soon. Syntax Hive · syntaxhive.site · syntaxhive333@gmail.com
      </Text>
    </ScrollView>
  );
}

function ProfileCard({ profile, history, onShare, onSaveProfile, onImportHistory }) {
  const [name, setName] = useState(profile?.name || '');
  const [email, setEmail] = useState(profile?.email || '');
  const [message, setMessage] = useState('');
  useEffect(() => { setName(profile?.name || ''); setEmail(profile?.email || ''); }, [profile]);

  const save = async () => {
    try {
      const next = tools.validateProfile({ name, email });
      await onSaveProfile(next);
      setMessage('Profile saved on this device.');
    } catch (e) { setMessage(e.message); }
  };
  const exportAll = async () => {
    try {
      const file = await saveText(tools.exportHistory(history, profile), 'converthive-history-export.json');
      onShare(file.uri, file.name);
    } catch (e) { setMessage(e.message || 'Export failed.'); }
  };
  const importAll = async () => {
    const res = await DocumentPicker.getDocumentAsync({ multiple: false, copyToCacheDirectory: true, type: 'application/json' });
    if (res.canceled || !res.assets?.length) return;
    try {
      const text = await FileSystem.readAsStringAsync(res.assets[0].uri);
      const imported = tools.importHistory(text);
      const merged = [...imported.history, ...history]
        .filter((h, i, arr) => arr.findIndex((x) => x.id === h.id) === i)
        .sort((a, b) => new Date(b.at) - new Date(a.at));
      onImportHistory(merged);
      if (imported.profile) onSaveProfile(imported.profile);
      setMessage(`Imported ${imported.history.length} history item${imported.history.length === 1 ? '' : 's'}.`);
    } catch (e) { setMessage(e.message || 'Import failed.'); }
  };

  return (
    <View style={[styles.usageCard, { marginTop: 18 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name="person-circle-outline" size={22} color={BRAND} />
        <Text style={styles.usageTitle}>Your profile</Text>
      </View>
      <Text style={styles.usageSub}>
        Stored only on this phone — no account needed, nothing uploaded.
        Cloud sync across devices is coming soon.
      </Text>
      <ToolInput label="Name" value={name} onChangeText={setName} placeholder="Your name" />
      <ToolInput label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com"
        keyboardType="email-address" autoCapitalize="none" />
      <Press style={styles.primaryBtn} onPress={save} accessibilityRole="button">
        <Text style={styles.primaryBtnText}>Save profile</Text>
      </Press>
      <View style={styles.twoBtns}>
        <Press style={styles.ghostBtn} onPress={exportAll} accessibilityRole="button">
          <Text style={styles.ghostBtnText}>Export history</Text>
        </Press>
        <Press style={styles.ghostBtn} onPress={importAll} accessibilityRole="button">
          <Text style={styles.ghostBtnText}>Import history</Text>
        </Press>
      </View>
      {!!message && <Text style={styles.updateStatus}>{message}</Text>}
    </View>
  );
}


function InfoRow({ label, value }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

/* ---------------- New tools (PDF editor, image tools, utilities) ---------------- */

const TOOL_META = {
  'pdf-watermark': ['Watermark PDF', 'Diagonal text on every page'],
  'pdf-pagenumbers': ['Page numbers', 'Number every page'],
  'pdf-addtext': ['Add text to PDF', 'Stamp a line of text on pages'],
  'pdf-reorder': ['Reorder pages', 'Rearrange pages in any order'],
  'pdf-delete': ['Delete pages', 'Remove pages you do not need'],
  'pdf-rotate': ['Rotate pages', 'Rotate chosen pages 90°'],
  'pdf-sign': ['Sign PDF', 'Type or draw your signature'],
  'pdf-fillform': ['Fill PDF form', 'Fill interactive form fields'],
  'image-preset': ['Resize preset', 'Passport, Instagram, YouTube sizes'],
  'image-targetkb': ['Compress to target KB', 'Shrink under a size limit'],
  'image-flip': ['Flip / rotate image', 'Mirror or rotate a photo'],
  'image-favicon': ['Favicon pack', 'All icon sizes in one ZIP'],
  'image-collage': ['Collage PDF', 'Grid collage, print-ready PDF'],
  qr: ['QR code generator', 'For links, Wi-Fi, text'],
  unit: ['Unit converter', 'Length, weight, temperature…'],
  currency: ['Currency converter', 'Approximate reference rates'],
  password: ['Password generator', 'Strong random passwords'],
  wordcount: ['Word counter', 'Words, characters, reading time'],
  json: ['JSON formatter', 'Pretty-print and validate'],
  base64: ['Base64', 'Encode and decode text'],
  colour: ['Colour converter', 'HEX · RGB · HSL'],
};

function ToolShell({ tool, onBack, children }) {
  const [title, sub] = TOOL_META[tool] || ['Tool', ''];
  return (
    <ScrollView contentContainerStyle={styles.screen} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      <View style={styles.convertHead}>
        <Pressable style={styles.iconBtn} onPress={onBack} accessibilityRole="button" accessibilityLabel="Back to tools">
          <Ionicons name="chevron-back" size={21} color={INK} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.convertTitle}>{title}</Text>
          <Text style={styles.convertSub}>{sub} · free · on-device</Text>
        </View>
        <View style={styles.pillReady}><Text style={styles.pillReadyText}>Free</Text></View>
      </View>
      {children}
    </ScrollView>
  );
}

function ToolInput({ label, style, ...props }) {
  return (
    <View style={{ marginTop: 14 }}>
      {!!label && <Text style={styles.toolLabel}>{label}</Text>}
      <TextInput
        style={[styles.toolInput, style]} placeholderTextColor={MUTED}
        accessibilityLabel={label || props.placeholder} {...props}
      />
    </View>
  );
}

function ChipRow({ options, value, onChange }) {
  return (
    <View style={[styles.formatChips, { marginTop: 10 }]}>
      {options.map(([v, label]) => (
        <Press key={String(v)} style={[styles.smallChip, value === v && styles.smallChipSelected]}
          accessibilityRole="button" accessibilityState={{ selected: value === v }}
          onPress={() => onChange(v)}>
          <Text style={[styles.smallChipText, value === v && { color: BRAND }]}>{label}</Text>
        </Press>
      ))}
    </View>
  );
}

function ToolResult({ result, onShare }) {
  if (!result) return null;
  return (
    <View style={{ marginTop: 18 }}>
      <View style={styles.list}>
        <FileRow name={result.name} sub={formatSize(result.size)}
          right={<View style={styles.pillReady}><Text style={styles.pillReadyText}>Ready</Text></View>} />
      </View>
      <Press style={styles.primaryBtn} onPress={() => onShare(result.uri, result.name)} accessibilityRole="button">
        <Text style={styles.primaryBtnText}>Download / Share file</Text>
      </Press>
    </View>
  );
}

function useToolRunner(onHistory) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const run = async (fn, label) => {
    setBusy(true); setError(''); setResult(null);
    try {
      const r = await fn();
      setResult(r);
      if (onHistory && r && r.name) {
        onHistory({
          id: `${Date.now()}-tool`, name: r.name, uri: r.uri, size: r.size,
          from: label || 'Tool', to: 'tool', at: new Date().toISOString(),
        });
      }
      return r;
    } catch (e) {
      setError(e.message || 'Something went wrong.');
      return null;
    } finally { setBusy(false); }
  };
  return { busy, result, error, run, setError };
}

function RunButton({ busy, label, onPress }) {
  return (
    <Press style={styles.primaryBtn} onPress={onPress} disabled={busy} accessibilityRole="button">
      {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryBtnText}>{label}</Text>}
    </Press>
  );
}

function PdfToolScreen({ tool, onBack, onShare, onHistory }) {
  const [file, setFile] = useState(null);
  const [pageCount, setPageCount] = useState(0);
  const [text, setText] = useState(tool === 'pdf-watermark' ? 'CONFIDENTIAL' : '');
  const [pages, setPages] = useState('');
  const [position, setPosition] = useState('bottom');
  const [fields, setFields] = useState(null);
  const [values, setValues] = useState({});
  const [strokes, setStrokes] = useState([]);
  const padRef = useRef(null);
  const { busy, result, error, run, setError } = useToolRunner(onHistory);
  const kind = tool.replace('pdf-', '');

  const pick = async () => {
    const res = await DocumentPicker.getDocumentAsync({ multiple: false, copyToCacheDirectory: true, type: 'application/pdf' });
    if (res.canceled || !res.assets?.length) return;
    const asset = { uri: res.assets[0].uri, name: res.assets[0].name, size: res.assets[0].size || 0 };
    setFile(asset); setFields(null); setValues({});
    try {
      setPageCount(await readPdfPageCount(asset));
      if (kind === 'fillform') {
        const found = await readFormFields(asset);
        setFields(found);
        if (!found.length) setError('This PDF has no fillable form fields. Try Add text or Sign instead.');
      }
    } catch (e) { setError(`Could not open that PDF: ${e.message || e}`); }
  };

  const execute = () => {
    if (!file) { setError('Choose a PDF first.'); return; }
    const params = {
      text, position,
      order: pages, pages: pages || undefined, angle: 90,
      name: text, strokes, date: new Date().toLocaleDateString(),
      values,
    };
    run(() => runPdfTool(file, kind, params), TOOL_META[tool][0]);
  };

  const padHandlers = {
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    onResponderGrant: (e) => {
      const { locationX, locationY } = e.nativeEvent;
      padRef.current = { w: 320, h: 120 };
      setStrokes((s) => [...s, [{ x: locationX / 320, y: locationY / 120 }]]);
    },
    onResponderMove: (e) => {
      const { locationX, locationY } = e.nativeEvent;
      setStrokes((s) => {
        if (!s.length) return s;
        const next = s.slice();
        next[next.length - 1] = [...next[next.length - 1], {
          x: Math.max(0, Math.min(1, locationX / 320)),
          y: Math.max(0, Math.min(1, locationY / 120)),
        }];
        return next;
      });
    },
  };

  return (
    <ToolShell tool={tool} onBack={onBack}>
      <Text style={styles.step}>1 · Your PDF</Text>
      {file ? (
        <View style={styles.list}>
          <FileRow name={file.name} sub={`${formatSize(file.size)}${pageCount ? ` · ${pageCount} page${pageCount === 1 ? '' : 's'}` : ''}`}
            right={<Pressable style={styles.removeBtn} onPress={() => { setFile(null); setPageCount(0); }} accessibilityRole="button" accessibilityLabel="Remove file">
              <Ionicons name="close" size={17} color={MUTED} /></Pressable>} />
        </View>
      ) : (
        <Press style={styles.dropZone} onPress={pick} accessibilityRole="button" accessibilityLabel="Choose a PDF">
          <View style={styles.dropIcon}><Ionicons name="document-text-outline" size={28} color="#fff" /></View>
          <Text style={styles.dropTitle}>Choose a PDF</Text>
          <Text style={styles.dropSub}>Stays on your phone — never uploaded</Text>
          <View style={styles.choosePill}><Text style={styles.chooseText}>Choose PDF</Text></View>
        </Press>
      )}

      <Text style={styles.step}>2 · Options</Text>
      {(kind === 'watermark' || kind === 'addtext') && (
        <ToolInput label={kind === 'watermark' ? 'Watermark text' : 'Text to add'} value={text} onChangeText={setText}
          placeholder={kind === 'watermark' ? 'CONFIDENTIAL' : 'e.g. Approved'} />
      )}
      {kind === 'addtext' && (
        <ChipRow options={[['top', 'Top'], ['center', 'Centre'], ['bottom', 'Bottom']]} value={position} onChange={setPosition} />
      )}
      {kind === 'reorder' && (
        <ToolInput label={`New page order${pageCount ? ` (1–${pageCount})` : ''}`} value={pages} onChangeText={setPages}
          placeholder="e.g. 3,1,2" keyboardType="numbers-and-punctuation" />
      )}
      {(kind === 'delete' || kind === 'rotate') && (
        <ToolInput label={kind === 'delete' ? 'Pages to delete' : 'Pages to rotate (blank = all)'}
          value={pages} onChangeText={setPages} placeholder="e.g. 2,4-6" keyboardType="numbers-and-punctuation" />
      )}
      {kind === 'pagenumbers' && (
        <Text style={styles.note}>Adds “Page 1 of {pageCount || '…'}” at the bottom centre of every page.</Text>
      )}
      {kind === 'sign' && (
        <>
          <ToolInput label="Type your signature (optional if you draw)" value={text} onChangeText={setText} placeholder="Your name" />
          <Text style={[styles.toolLabel, { marginTop: 16 }]}>Or draw it</Text>
          <View style={styles.signPad} {...padHandlers} accessibilityLabel="Signature drawing pad">
            {strokes.flatMap((stroke, si) => stroke.map((p, pi) => (
              <View key={`${si}-${pi}`} style={[styles.signDot, { left: p.x * 320 - 2, top: p.y * 120 - 2 }]} />
            )))}
            {strokes.length === 0 && <Text style={styles.signHint}>Draw here with your finger</Text>}
          </View>
          {strokes.length > 0 && (
            <Pressable style={styles.textBtn} onPress={() => setStrokes([])} accessibilityRole="button">
              <Text style={styles.textBtnText}>Clear drawing</Text>
            </Pressable>
          )}
          <Text style={styles.note}>Signature is placed bottom-right of the last page with the date. This is a visual signature, not a cryptographic certificate.</Text>
        </>
      )}
      {kind === 'fillform' && fields && fields.length > 0 && fields.map((f) => (
        <ToolInput key={f.name} label={f.name} value={values[f.name] || ''}
          onChangeText={(v) => setValues((prev) => ({ ...prev, [f.name]: v }))}
          placeholder={f.checked !== null ? 'yes / no' : f.value || 'Type here'} />
      ))}

      {!!error && <Text style={styles.errorBox}>{error}</Text>}
      <RunButton busy={busy} label={TOOL_META[tool][0]} onPress={execute} />
      <ToolResult result={result} onShare={onShare} />
    </ToolShell>
  );
}

function ImageToolScreen({ tool, onBack, onShare, onHistory }) {
  const [files, setFiles] = useState([]);
  const [preset, setPreset] = useState(tools.IMAGE_PRESETS[0]);
  const [targetKB, setTargetKB] = useState('100');
  const [flip, setFlip] = useState('horizontal');
  const [rotate, setRotate] = useState(0);
  const { busy, result, error, run, setError } = useToolRunner(onHistory);
  const kind = tool.replace('image-', '');
  const multi = kind === 'collage';

  const pick = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { Alert.alert('Permission needed', 'Allow photo access to pick images.'); return; }
    const res = await ImagePicker.launchImageLibraryAsync({ allowsMultipleSelection: multi, quality: 1 });
    if (!res.canceled && res.assets?.length) {
      setFiles(res.assets.map((a) => ({
        uri: a.uri,
        name: a.fileName || `photo-${Date.now()}.jpg`,
        size: a.fileSize || 0,
      })));
    }
  };

  const execute = () => {
    if (!files.length) { setError(multi ? 'Pick at least two images first.' : 'Pick an image first.'); return; }
    if (multi && files.length < 2) { setError('Pick at least two images for a collage.'); return; }
    run(async () => {
      if (kind === 'preset') return imagePreset(files[0], preset);
      if (kind === 'targetkb') {
        const r = await imageCompressToTarget(files[0], Number(targetKB) || 100);
        if (!r.underTarget) Alert.alert('Compressed', `Smallest possible was ${r.achievedKB} KB (target ${targetKB} KB).`);
        return r;
      }
      if (kind === 'flip') return imageFlipRotate(files[0], { flip: flip === 'none' ? null : flip, rotate });
      if (kind === 'favicon') return imageFaviconPack(files[0]);
      return imageCollagePdf(files);
    }, TOOL_META[tool][0]);
  };

  return (
    <ToolShell tool={tool} onBack={onBack}>
      <Text style={styles.step}>1 · Your image{multi ? 's' : ''}</Text>
      {files.length ? (
        <View style={styles.list}>
          {files.map((f, i) => (
            <View key={`${f.uri}-${i}`} style={i > 0 ? styles.rowDivider : null}>
              <FileRow name={f.name} sub={formatSize(f.size)}
                right={<Pressable style={styles.removeBtn} onPress={() => setFiles(files.filter((_, j) => j !== i))}
                  accessibilityRole="button" accessibilityLabel={`Remove ${f.name}`}>
                  <Ionicons name="close" size={17} color={MUTED} /></Pressable>} />
            </View>
          ))}
        </View>
      ) : (
        <Press style={styles.dropZone} onPress={pick} accessibilityRole="button" accessibilityLabel="Choose image">
          <View style={styles.dropIcon}><Ionicons name="image-outline" size={28} color="#fff" /></View>
          <Text style={styles.dropTitle}>Choose image{multi ? 's' : ''}</Text>
          <Text style={styles.dropSub}>JPG, PNG, WebP, HEIC — stays on your phone</Text>
          <View style={styles.choosePill}><Text style={styles.chooseText}>Choose image{multi ? 's' : ''}</Text></View>
        </Press>
      )}
      {files.length > 0 && (
        <Press style={[styles.ghostBtn, { marginTop: 12 }]} onPress={pick} accessibilityRole="button">
          <Text style={styles.ghostBtnText}>{multi ? 'Add more images' : 'Choose a different image'}</Text>
        </Press>
      )}

      <Text style={styles.step}>2 · Options</Text>
      {kind === 'preset' && (
        <View style={styles.formatChips}>
          {tools.IMAGE_PRESETS.map((p) => (
            <Press key={p.id} style={[styles.formatChip, preset.id === p.id && styles.formatChipSelected]}
              accessibilityRole="button" accessibilityState={{ selected: preset.id === p.id }}
              onPress={() => setPreset(p)}>
              <Text style={[styles.formatChipText, preset.id === p.id && { color: BRAND }]}>
                {p.label} · {p.width}×{p.height}
              </Text>
            </Press>
          ))}
        </View>
      )}
      {kind === 'preset' && <Text style={styles.note}>Centre-cropped to the exact size ({preset.note}). Output is JPG.</Text>}
      {kind === 'targetkb' && (
        <>
          <ToolInput label="Target size (KB)" value={targetKB} onChangeText={setTargetKB} keyboardType="numeric" placeholder="100" />
          <ChipRow options={[['50', '50 KB'], ['100', '100 KB'], ['200', '200 KB'], ['500', '500 KB']]}
            value={targetKB} onChange={setTargetKB} />
          <Text style={styles.note}>Perfect for forms that demand “photo under 100 KB”. Quality is searched automatically; dimensions shrink only if needed.</Text>
        </>
      )}
      {kind === 'flip' && (
        <>
          <Text style={styles.toolLabel}>Flip</Text>
          <ChipRow options={[['none', 'None'], ['horizontal', 'Mirror ↔'], ['vertical', 'Flip ↕']]} value={flip} onChange={setFlip} />
          <Text style={[styles.toolLabel, { marginTop: 14 }]}>Rotate</Text>
          <ChipRow options={[[0, '0°'], [90, '90°'], [180, '180°'], [270, '270°']]} value={rotate} onChange={setRotate} />
          <Text style={styles.note}>Photo filters need a native app update and are coming soon — flip, rotate, crop-size and compress all work now.</Text>
        </>
      )}
      {kind === 'favicon' && (
        <Text style={styles.note}>Creates PNG icons at {tools.FAVICON_SIZES.join(', ')} px in one ZIP — browser tab, Apple touch and PWA sizes included.</Text>
      )}
      {kind === 'collage' && (
        <Text style={styles.note}>Images are arranged in a grid on one A4 page and saved as a print-ready PDF.</Text>
      )}

      {!!error && <Text style={styles.errorBox}>{error}</Text>}
      <RunButton busy={busy} label={TOOL_META[tool][0]} onPress={execute} />
      <ToolResult result={result} onShare={onShare} />
    </ToolShell>
  );
}

function QrToolScreen({ onBack, onShare, onHistory }) {
  const [text, setText] = useState('https://converthive-web.vercel.app');
  const [qr, setQr] = useState(null);
  const { busy, result, error, run, setError } = useToolRunner(onHistory);
  const generate = () => {
    try { setQr(encodeQr(text.trim())); setError(''); }
    catch (e) { setQr(null); setError(e.message || 'Could not make that QR code.'); }
  };
  const cell = qr ? Math.max(3, Math.floor(280 / qr.size)) : 0;
  return (
    <ToolShell tool="qr" onBack={onBack}>
      <ToolInput label="Link or text" value={text} onChangeText={setText} placeholder="https://…" autoCapitalize="none" />
      {!!error && <Text style={styles.errorBox}>{error}</Text>}
      <RunButton busy={false} label="Generate QR code" onPress={generate} />
      {qr && (
        <View style={{ alignItems: 'center', marginTop: 22 }}>
          <View style={[styles.qrBox, { width: cell * qr.size + 24, height: cell * qr.size + 24 }]}>
            {qr.modules.map((row, y) => (
              <View key={y} style={{ flexDirection: 'row' }}>
                {row.map((dark, x) => (
                  <View key={x} style={{ width: cell, height: cell, backgroundColor: dark ? INK : '#fff' }} />
                ))}
              </View>
            ))}
          </View>
          <Text style={[styles.fileSub, { marginTop: 10 }]}>Version {qr.version} · scan to test</Text>
          <View style={[styles.twoBtns, { alignSelf: 'stretch' }]}>
            <Press style={styles.ghostBtn} accessibilityRole="button"
              onPress={() => run(() => saveQr(qr, 'svg'), 'QR code')}>
              <Text style={styles.ghostBtnText}>Save SVG</Text>
            </Press>
            <Press style={styles.ghostBtn} accessibilityRole="button"
              onPress={() => run(() => saveQr(qr, 'pdf'), 'QR code')}>
              <Text style={styles.ghostBtnText}>Save PDF</Text>
            </Press>
          </View>
        </View>
      )}
      <ToolResult result={result} onShare={onShare} />
    </ToolShell>
  );
}

function UtilityScreen({ tool, onBack, onShare, onHistory }) {
  if (tool === 'qr') return <QrToolScreen onBack={onBack} onShare={onShare} onHistory={onHistory} />;
  const [input, setInput] = useState(tool === 'colour' ? '#5B3DF0' : tool === 'json' ? '{"hello":"world"}' : '');
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [amount, setAmount] = useState('1');
  const [group, setGroup] = useState('length');
  const [from, setFrom] = useState(tool === 'currency' ? 'USD' : 'km');
  const [to, setTo] = useState(tool === 'currency' ? 'PKR' : 'mi');
  const [pwLength, setPwLength] = useState('16');
  const [pwSymbols, setPwSymbols] = useState(true);

  const unitOptions = Object.keys(tools.UNITS[group].units).map((u) => [u, u]);
  const currencyOptions = Object.keys(tools.CURRENCY.rates).map((c) => [c, c]);

  const compute = () => {
    setError('');
    try {
      if (tool === 'unit') {
        const v = tools.convertUnit(group, Number(amount), from, to);
        setOutput(`${amount} ${from} = ${Number(v.toFixed(6))} ${to}`);
      } else if (tool === 'currency') {
        const v = tools.convertCurrency(Number(amount), from, to);
        setOutput(`${amount} ${from} ≈ ${v.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${to}`);
      } else if (tool === 'password') {
        setOutput(tools.generatePassword({ length: Number(pwLength) || 16, symbols: pwSymbols }));
      } else if (tool === 'wordcount') {
        const c = tools.wordCount(input);
        setOutput(`${c.words} words · ${c.characters} characters (${c.charactersNoSpaces} without spaces)\n${c.sentences} sentences · ${c.paragraphs} paragraphs · ~${c.readingMinutes} min read`);
      } else if (tool === 'json') {
        setOutput(tools.formatJson(input));
      } else if (tool === 'colour') {
        const c = tools.describeColor(input);
        setOutput(`${c.hex}\n${c.rgb}\n${c.hsl}`);
      }
    } catch (e) { setError(e.message || 'Check your input.'); setOutput(''); }
  };

  return (
    <ToolShell tool={tool} onBack={onBack}>
      {tool === 'unit' && (
        <>
          <ChipRow options={Object.keys(tools.UNITS).map((g) => [g, g[0].toUpperCase() + g.slice(1)])}
            value={group} onChange={(g) => { setGroup(g); const ks = Object.keys(tools.UNITS[g].units); setFrom(ks[0]); setTo(ks[1] || ks[0]); }} />
          <ToolInput label="Amount" value={amount} onChangeText={setAmount} keyboardType="numeric" />
          <Text style={[styles.toolLabel, { marginTop: 14 }]}>From</Text>
          <ChipRow options={unitOptions} value={from} onChange={setFrom} />
          <Text style={[styles.toolLabel, { marginTop: 14 }]}>To</Text>
          <ChipRow options={unitOptions} value={to} onChange={setTo} />
        </>
      )}
      {tool === 'currency' && (
        <>
          <ToolInput label="Amount" value={amount} onChangeText={setAmount} keyboardType="numeric" />
          <Text style={[styles.toolLabel, { marginTop: 14 }]}>From</Text>
          <ChipRow options={currencyOptions} value={from} onChange={setFrom} />
          <Text style={[styles.toolLabel, { marginTop: 14 }]}>To</Text>
          <ChipRow options={currencyOptions} value={to} onChange={setTo} />
          <Text style={styles.note}>Approximate reference rates from {tools.CURRENCY.updated} — not live market rates. Check your bank before exchanging money.</Text>
        </>
      )}
      {tool === 'password' && (
        <>
          <ToolInput label="Length" value={pwLength} onChangeText={setPwLength} keyboardType="numeric" />
          <ChipRow options={[[true, 'With symbols'], [false, 'Letters + numbers']]} value={pwSymbols} onChange={setPwSymbols} />
        </>
      )}
      {(tool === 'wordcount' || tool === 'json' || tool === 'base64' || tool === 'colour') && (
        <ToolInput label={tool === 'colour' ? 'Hex colour' : 'Your text'} value={input} onChangeText={setInput}
          placeholder={tool === 'colour' ? '#5B3DF0' : 'Type or paste here…'}
          multiline={tool !== 'colour'} autoCapitalize="none"
          style={tool === 'colour' ? undefined : { minHeight: 110, textAlignVertical: 'top' }} />
      )}
      {tool === 'colour' && /^#?[0-9a-f]{3,6}$/i.test(input.trim()) && (
        <View style={[styles.colourSwatch, { backgroundColor: input.startsWith('#') ? input : `#${input}` }]} />
      )}

      {!!error && <Text style={styles.errorBox}>{error}</Text>}
      {tool === 'base64' ? (
        <View style={styles.twoBtns}>
          <Press style={[styles.primaryBtn, { flex: 1, marginTop: 20 }]} accessibilityRole="button"
            onPress={() => { setError(''); try { setOutput(tools.textToBase64(input)); } catch (e) { setError(e.message); } }}>
            <Text style={styles.primaryBtnText}>Encode</Text>
          </Press>
          <Press style={[styles.primaryBtn, { flex: 1, marginTop: 20, backgroundColor: INK }]} accessibilityRole="button"
            onPress={() => { setError(''); try { setOutput(tools.base64ToText(input)); } catch (e) { setError(e.message); setOutput(''); } }}>
            <Text style={styles.primaryBtnText}>Decode</Text>
          </Press>
        </View>
      ) : (
        <RunButton busy={false} label={tool === 'password' ? 'Generate password' : 'Convert'} onPress={compute} />
      )}

      {!!output && (
        <View style={[styles.usageCard, { marginTop: 18 }]}>
          <Text style={styles.toolLabel}>Result</Text>
          <Text selectable style={styles.toolOutput}>{output}</Text>
          <Text style={styles.fileSub}>Long-press to copy</Text>
        </View>
      )}
    </ToolShell>
  );
}

function ToolScreen({ tool, onBack, onShare, onHistory }) {
  if (tool.startsWith('pdf-')) return <PdfToolScreen tool={tool} onBack={onBack} onShare={onShare} onHistory={onHistory} />;
  if (tool.startsWith('image-')) return <ImageToolScreen tool={tool} onBack={onBack} onShare={onShare} onHistory={onHistory} />;
  return <UtilityScreen tool={tool} onBack={onBack} onShare={onShare} onHistory={onHistory} />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: BG },
  screen: { paddingHorizontal: 20, paddingTop: 56, paddingBottom: 28 },
  splash: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 50,
    backgroundColor: BG, alignItems: 'center', justifyContent: 'center', gap: 18,
  },
  splashName: { fontSize: 32, fontWeight: '800', color: INK, letterSpacing: -0.5 },
  splashSub: { fontSize: 11, fontWeight: '700', color: MUTED, letterSpacing: 2, marginTop: 4 },
  updateBanner: {
    backgroundColor: AMBER_SOFT, flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 16, paddingTop: 44, paddingBottom: 10,
  },
  updateBannerText: { color: INK, fontWeight: '700', fontSize: 13.5 },
  header: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 18 },
  headerActions: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  eyebrow: { fontSize: 13, fontWeight: '600', color: MUTED },
  title: { fontSize: 26, fontWeight: '800', color: INK, letterSpacing: -0.5, lineHeight: 30, marginTop: 2 },
  iconBtn: {
    width: 40, height: 40, borderRadius: 13, backgroundColor: SURFACE, borderWidth: 1,
    borderColor: LINE, alignItems: 'center', justifyContent: 'center',
  },
  dot: {
    position: 'absolute', top: 8, right: 9, width: 8, height: 8, borderRadius: 4,
    backgroundColor: RED, borderWidth: 1.5, borderColor: '#fff',
  },
  avatar: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: BRAND,
    borderWidth: 2, borderColor: AMBER, alignItems: 'center', justifyContent: 'center',
  },
  avatarText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  searchBar: {
    height: 50, borderRadius: 14, backgroundColor: SURFACE, borderWidth: 1, borderColor: LINE,
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16,
  },
  searchPlaceholder: { color: MUTED, fontSize: 14.5, fontWeight: '500' },
  searchInputWrap: {
    height: 50, borderRadius: 14, backgroundColor: SURFACE, borderWidth: 1, borderColor: LINE,
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, marginBottom: 16,
  },
  searchInput: { flex: 1, fontSize: 15, color: INK, paddingVertical: 0 },
  pageRangeInput: { marginTop: 8, marginBottom: 0, color: INK, fontSize: 15 },
  dropZone: {
    marginTop: 16, backgroundColor: BRAND_SOFT, borderWidth: 2, borderStyle: 'dashed',
    borderColor: '#B9A7FF', borderRadius: 20, paddingVertical: 28, paddingHorizontal: 20,
    alignItems: 'center', gap: 6,
  },
  dropIcon: {
    width: 60, height: 60, borderRadius: 18, backgroundColor: BRAND, alignItems: 'center',
    justifyContent: 'center', marginBottom: 6,
    shadowColor: BRAND, shadowOpacity: 0.35, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 6,
  },
  dropTitle: { fontSize: 16.5, fontWeight: '800', color: INK, textAlign: 'center' },
  dropSub: { color: MUTED, fontSize: 13, textAlign: 'center' },
  choosePill: { marginTop: 10, backgroundColor: INK, borderRadius: 999, paddingVertical: 12, paddingHorizontal: 26 },
  chooseText: { color: BG, fontWeight: '800', fontSize: 15 },
  sourceChips: { flexDirection: 'row', gap: 8, marginTop: 14, justifyContent: 'center', flexWrap: 'wrap' },
  sourceChip: {
    backgroundColor: SURFACE, borderWidth: 1, borderColor: LINE, borderRadius: 999,
    paddingVertical: 8, paddingHorizontal: 14,
  },
  sourceChipText: { color: MUTED, fontWeight: '700', fontSize: 12.5 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 24, marginBottom: 12 },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: INK },
  seeAll: { color: BRAND, fontWeight: '700', fontSize: 14 },
  popGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  popCard: {
    width: '48.2%', backgroundColor: SURFACE, borderWidth: 1, borderColor: LINE,
    borderRadius: 18, padding: 16, gap: 5, overflow: 'hidden',
  },
  popAccent: {
    position: 'absolute', top: 0, left: 0, right: 0, height: 3,
    backgroundColor: BRAND,
  },
  popTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  popCta: { marginTop: 8, color: BRAND, fontWeight: '800', fontSize: 12.5 },
  badgePair: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  badge: { borderRadius: 7, paddingVertical: 4, paddingHorizontal: 8 },
  badgeText: { color: '#fff', fontWeight: '700', fontSize: 10.5, letterSpacing: 0.3 },
  badgeArrow: { color: MUTED, fontSize: 13 },
  popTitle: { fontSize: 15, fontWeight: '800', color: INK },
  popSub: { color: MUTED, fontSize: 12.5, lineHeight: 17 },
  list: { backgroundColor: SURFACE, borderWidth: 1, borderColor: LINE, borderRadius: 18, overflow: 'hidden' },
  rowDivider: { borderTopWidth: 1, borderTopColor: LINE },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingHorizontal: 16 },
  fileTile: {
    minWidth: 46, height: 46, paddingHorizontal: 5, borderRadius: 13,
    alignItems: 'center', justifyContent: 'center',
  },
  fileTileText: { color: '#fff', fontWeight: '700', fontSize: 10.5 },
  fileName: { fontSize: 14.5, fontWeight: '700', color: INK },
  fileSub: { color: MUTED, fontSize: 12.5, marginTop: 2 },
  pillReady: { backgroundColor: GREEN_SOFT, borderRadius: 999, paddingVertical: 5, paddingHorizontal: 11 },
  pillReadyText: { color: GREEN, fontWeight: '800', fontSize: 11.5 },
  pillPro: { backgroundColor: AMBER_SOFT, borderRadius: 999, paddingVertical: 5, paddingHorizontal: 11 },
  pillProText: { color: '#9A6A00', fontWeight: '800', fontSize: 11.5 },
  empty: { color: MUTED, textAlign: 'center', paddingVertical: 28, paddingHorizontal: 16, fontSize: 14 },
  catCard: {
    flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: SURFACE,
    borderWidth: 1, borderColor: LINE, borderRadius: 18, padding: 16, marginBottom: 12,
  },
  count: { color: MUTED, fontSize: 12.5, fontWeight: '700' },
  convertHead: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 6 },
  convertTitle: { fontSize: 21, fontWeight: '800', color: INK, letterSpacing: -0.4 },
  convertSub: { color: MUTED, fontSize: 13, marginTop: 2 },
  netBadge: { borderRadius: 999, paddingVertical: 5, paddingHorizontal: 11 },
  netBadgeText: { fontWeight: '800', fontSize: 11.5 },
  step: {
    fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 1,
    color: MUTED, marginTop: 22, marginBottom: 10,
  },
  removeBtn: {
    width: 32, height: 32, borderRadius: 16, backgroundColor: SURFACE2,
    alignItems: 'center', justifyContent: 'center',
  },
  itemError: { color: '#B3261E', fontSize: 13, paddingHorizontal: 16, paddingBottom: 12, lineHeight: 18 },
  queueFileLabel: { fontSize: 13, fontWeight: '700', color: MUTED, marginBottom: 8 },
  formatChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  formatChip: {
    flexDirection: 'row', alignItems: 'center', gap: 9, backgroundColor: SURFACE,
    borderWidth: 1.5, borderColor: LINE, borderRadius: 14, paddingVertical: 11, paddingHorizontal: 15,
  },
  formatChipSelected: { backgroundColor: BRAND_SOFT, borderColor: BRAND },
  formatChipText: { fontSize: 14.5, fontWeight: '700', color: INK },
  smallChip: {
    backgroundColor: SURFACE, borderWidth: 1, borderColor: LINE, borderRadius: 999,
    paddingVertical: 7, paddingHorizontal: 12,
  },
  smallChipSelected: { backgroundColor: BRAND_SOFT, borderColor: BRAND },
  smallChipText: { fontSize: 12.5, fontWeight: '700', color: MUTED },
  onlineNote: {
    color: '#9A6A00', backgroundColor: AMBER_SOFT, borderRadius: 12, padding: 12,
    fontSize: 13.5, lineHeight: 19, marginBottom: 12, overflow: 'hidden',
  },
  segmented: { flexDirection: 'row', backgroundColor: SURFACE2, borderRadius: 14, padding: 4, gap: 4 },
  segment: { flex: 1, borderRadius: 11, paddingVertical: 11, alignItems: 'center' },
  segmentSelected: {
    backgroundColor: BRAND, shadowColor: BRAND, shadowOpacity: 0.3,
    shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3,
  },
  segmentText: { fontSize: 13.5, fontWeight: '700', color: MUTED },
  segmentTextSelected: { color: '#fff' },
  primaryBtn: {
    marginTop: 20, backgroundColor: BRAND, borderRadius: 15, paddingVertical: 16,
    alignItems: 'center', justifyContent: 'center',
    shadowColor: BRAND, shadowOpacity: 0.32, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 5,
  },
  primaryBtnText: { color: '#fff', fontWeight: '800', fontSize: 16 },
  ghostBtn: {
    flex: 1, backgroundColor: SURFACE, borderWidth: 1, borderColor: LINE, borderRadius: 15,
    paddingVertical: 14, alignItems: 'center', justifyContent: 'center',
  },
  ghostBtnText: { color: INK, fontWeight: '800', fontSize: 14.5 },
  twoBtns: { flexDirection: 'row', gap: 12, marginTop: 12 },
  textBtn: { paddingVertical: 16, alignItems: 'center' },
  textBtnText: { color: BRAND, fontWeight: '700', fontSize: 15 },
  privacyRow: { flexDirection: 'row', gap: 6, justifyContent: 'center', marginTop: 14, paddingHorizontal: 8 },
  privacyText: { color: MUTED, fontSize: 12.5, lineHeight: 17, textAlign: 'center', flexShrink: 1 },
  errorBox: {
    backgroundColor: '#FDECEC', color: '#B3261E', borderRadius: 14, padding: 13,
    fontSize: 14, marginTop: 16, overflow: 'hidden',
  },
  progressWrap: { alignItems: 'center', paddingVertical: 44, paddingHorizontal: 10 },
  ringWrap: { width: 150, height: 150, alignItems: 'center', justifyContent: 'center' },
  ringTrack: {
    position: 'absolute', width: 150, height: 150, borderRadius: 75,
    borderWidth: 12, borderColor: BRAND_SOFT,
  },
  ringArc: {
    position: 'absolute', width: 150, height: 150, borderRadius: 75, borderWidth: 12,
    borderColor: 'transparent', borderTopColor: BRAND, borderRightColor: BRAND,
  },
  percent: { fontSize: 36, fontWeight: '800', color: INK },
  progressLabel: { fontSize: 17, fontWeight: '800', color: INK, marginTop: 22, marginBottom: 6 },
  mutedCenter: { color: MUTED, fontSize: 13.5, textAlign: 'center', lineHeight: 19 },
  checkCircle: {
    width: 76, height: 76, borderRadius: 38, backgroundColor: GREEN_SOFT,
    alignItems: 'center', justifyContent: 'center', alignSelf: 'center',
    marginTop: 18, marginBottom: 14,
  },
  doneTitle: { fontSize: 23, fontWeight: '800', color: INK, textAlign: 'center', marginBottom: 6 },
  note: {
    color: MUTED, fontSize: 13, lineHeight: 19, backgroundColor: SURFACE, borderWidth: 1,
    borderColor: LINE, borderRadius: 16, padding: 15, marginTop: 18, overflow: 'hidden',
  },
  usageCard: {
    backgroundColor: SURFACE, borderWidth: 1, borderColor: LINE, borderRadius: 18,
    padding: 18, marginBottom: 16, gap: 4,
  },
  usageTitle: { fontSize: 16, fontWeight: '800', color: INK },
  usageSub: { color: MUTED, fontSize: 13.5, lineHeight: 19, marginTop: 4, marginBottom: 10 },
  meter: { height: 10, borderRadius: 999, backgroundColor: SURFACE2, overflow: 'hidden' },
  meterFill: { height: '100%', backgroundColor: BRAND, borderRadius: 999 },
  proCard: { backgroundColor: INK, borderRadius: 24, padding: 26, overflow: 'hidden' },
  proGlow: {
    position: 'absolute', top: -90, right: -90, width: 240, height: 240, borderRadius: 120,
    backgroundColor: 'rgba(255,176,32,0.28)',
  },
  proEyebrow: { color: AMBER, fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 1.4 },
  price: { color: '#fff', fontSize: 42, fontWeight: '800', marginTop: 10 },
  pricePer: { fontSize: 16, color: '#A3A9BF', fontWeight: '600' },
  proSub: { color: '#C9CDDB', fontSize: 14.5, marginTop: 2, marginBottom: 18 },
  proPoint: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 11 },
  proPointText: { color: '#fff', fontSize: 14.5, flex: 1 },
  amberBtn: {
    marginTop: 12, backgroundColor: AMBER, borderRadius: 15, paddingVertical: 16,
    alignItems: 'center', justifyContent: 'center',
  },
  amberBtnText: { color: '#231A00', fontWeight: '800', fontSize: 16 },
  proFoot: { color: '#A3A9BF', fontSize: 12.5, textAlign: 'center', marginTop: 13 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 26, justifyContent: 'center' },
  brandName: { fontSize: 17, fontWeight: '800', color: INK },
  brandSub: { color: MUTED, fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 5, gap: 10 },
  infoLabel: { color: MUTED, fontSize: 13.5 },
  infoValue: { color: INK, fontWeight: '600', fontSize: 13 },
  updateStatus: {
    color: INK, backgroundColor: BRAND_SOFT, borderRadius: 12, padding: 12,
    fontSize: 13.5, lineHeight: 19, marginTop: 10, overflow: 'hidden',
  },
  tabBar: {
    flexDirection: 'row', alignItems: 'flex-end', backgroundColor: 'rgba(255,255,255,0.97)',
    borderTopWidth: 1, borderTopColor: LINE, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 20,
  },
  tabItem: { flex: 1, alignItems: 'center', gap: 3, paddingVertical: 4 },
  tabLabel: { fontSize: 10.5, fontWeight: '700', color: MUTED },
  tabLabelActive: { color: BRAND },
  toolLabel: { fontSize: 13, fontWeight: '800', color: INK, marginBottom: 8 },
  toolInput: {
    minHeight: 50, borderRadius: 14, backgroundColor: SURFACE, borderWidth: 1,
    borderColor: LINE, paddingHorizontal: 16, paddingVertical: 12, fontSize: 15, color: INK,
  },
  toolOutput: { fontSize: 16, fontWeight: '700', color: INK, lineHeight: 24, marginVertical: 6 },
  signPad: {
    height: 120, borderRadius: 16, backgroundColor: SURFACE, borderWidth: 1.5,
    borderStyle: 'dashed', borderColor: '#B9A7FF', overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center',
  },
  signDot: { position: 'absolute', width: 4, height: 4, borderRadius: 2, backgroundColor: '#1A1F59' },
  signHint: { color: MUTED, fontSize: 14 },
  qrBox: {
    backgroundColor: '#fff', borderWidth: 1, borderColor: LINE, borderRadius: 18,
    padding: 12, alignItems: 'center', justifyContent: 'center',
  },
  colourSwatch: { height: 72, borderRadius: 16, marginTop: 14, borderWidth: 1, borderColor: LINE },
  centerBtn: {
    width: 58, height: 58, borderRadius: 29, backgroundColor: BRAND, borderWidth: 4,
    borderColor: '#fff', alignItems: 'center', justifyContent: 'center',
    marginTop: -30, marginHorizontal: 6, marginBottom: 2,
    shadowColor: BRAND, shadowOpacity: 0.42, shadowRadius: 16, shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
});
