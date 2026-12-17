import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Animated, Easing, Image, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import * as Network from 'expo-network';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';

import { CATALOGUE, OUTPUTS, OUTPUT_LABELS, SERVER_ONLY_EXTS } from './lib/catalogue';
import { convertFile, mergePdfFiles, zipResults, requestOnlinePro, extOf, formatSize } from './lib/engine';
import { updateInfo, checkForUpdate, downloadUpdate, restartToInstall, launchUpdateCheck } from './lib/updates';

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
  ['PDF', 'PDF tools', 'Merge, split, compress, sign, protect', '12 tools'],
  ['JPG', 'Images', 'JPG, PNG, WebP, HEIC, GIF, SVG, resize', '12 tools'],
  ['XLSX', 'Excel & data', 'XLSX, CSV, JSON, XML, YAML', '8 tools'],
  ['PPTX', 'Presentations', 'PowerPoint to PDF & images', '4 tools'],
  ['OCR', 'AI & OCR', 'Scan to Word, translate, summarise', 'Soon'],
];

const HISTORY_KEY = 'converthive-history-v1';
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
        {tab === 'tools' && <ToolsScreen onPick={pickDocuments} />}
        {tab === 'convert' && (
          <ConvertScreen
            queue={queue} phase={phase} progress={progress} error={error}
            mergeMode={mergeMode} setMergeMode={setMergeMode}
            quality={quality} setQuality={setQuality}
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
        {tab === 'pro' && <ProScreen online={online} todayCount={todayCount} />}
      </Animated.View>

      <BottomNav tab={tab} setTab={setTab} />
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

function ToolsScreen({ onPick }) {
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
          onPress={() => setQuery(name === 'AI & OCR' ? 'OCR' : name === 'Presentations' ? 'PPTX' : name.split(' ')[0])}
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
              <Press style={styles.fileRow} onPress={() => onPick(t.status === 'offline'
                  ? ({ compress: 'compress-pdf', split: 'split-zip', rotate: 'rotate-pdf', 'extract pages': 'extract-pdf', info: 'info-txt', merge: undefined }[t.to.toLowerCase()] ?? t.to.toLowerCase())
                  : undefined)} accessibilityRole="button"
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

function ProScreen({ online, todayCount }) {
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

function InfoRow({ label, value }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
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
  centerBtn: {
    width: 58, height: 58, borderRadius: 29, backgroundColor: BRAND, borderWidth: 4,
    borderColor: '#fff', alignItems: 'center', justifyContent: 'center',
    marginTop: -30, marginHorizontal: 6, marginBottom: 2,
    shadowColor: BRAND, shadowOpacity: 0.42, shadowRadius: 16, shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
});
