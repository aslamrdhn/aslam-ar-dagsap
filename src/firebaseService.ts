import { initializeApp, FirebaseApp, getApps } from 'firebase/app';
import {
  getAuth,
  Auth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import {
  getFirestore,
  Firestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  deleteDoc,
  collection,
  query,
  where,
  writeBatch,
} from 'firebase/firestore';
import defaultAppletConfig from '../firebase-applet-config.json';
import { AppSettings, CustomerMaster, InvoiceRecord } from './types';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export interface CustomFirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  firestoreDatabaseId?: string;
  allowedOwnerUid?: string;
}

const CUSTOM_CONFIG_KEY = 'dee_ar_custom_firebase_config';
const MODE_KEY = 'dee_ar_storage_mode'; // 'local' | 'firebase'

let firebaseApp: FirebaseApp | null = null;
let firestoreDb: Firestore | null = null;
let firebaseAuth: Auth | null = null;

export function getStoredMode(): 'local' | 'firebase' {
  const m = localStorage.getItem(MODE_KEY);
  return m === 'firebase' ? 'firebase' : 'local';
}

export function setStoredMode(mode: 'local' | 'firebase'): void {
  localStorage.setItem(MODE_KEY, mode);
}

export function getActiveFirebaseConfig(): CustomFirebaseConfig {
  const customRaw = localStorage.getItem(CUSTOM_CONFIG_KEY);
  if (customRaw) {
    try {
      const parsed = JSON.parse(customRaw);
      if (parsed && parsed.apiKey && parsed.projectId) {
        return parsed;
      }
    } catch {
      // fallback to applet config
    }
  }
  return defaultAppletConfig as CustomFirebaseConfig;
}

export function saveCustomFirebaseConfig(cfg: CustomFirebaseConfig | null): void {
  if (!cfg) {
    localStorage.removeItem(CUSTOM_CONFIG_KEY);
  } else {
    localStorage.setItem(CUSTOM_CONFIG_KEY, JSON.stringify(cfg));
  }
}

export function initFirebaseServices(): {
  app: FirebaseApp | null;
  db: Firestore | null;
  auth: Auth | null;
} {
  try {
    const cfg = getActiveFirebaseConfig();
    if (!cfg || !cfg.apiKey || !cfg.projectId) {
      return { app: null, db: null, auth: null };
    }
    if (!firebaseApp) {
      const existing = getApps();
      firebaseApp = existing.length > 0 ? existing[0] : initializeApp(cfg);
      firestoreDb = cfg.firestoreDatabaseId
        ? getFirestore(firebaseApp, cfg.firestoreDatabaseId)
        : getFirestore(firebaseApp);
      firebaseAuth = getAuth(firebaseApp);
    }
    return { app: firebaseApp, db: firestoreDb, auth: firebaseAuth };
  } catch (err) {
    console.warn('Auto-fallback ke Mode Demo Lokal karena inisialisasi Firebase gagal:', err);
    return { app: null, db: null, auth: null };
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const { auth } = initFirebaseServices();
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<{ ok: boolean; message: string }> {
  const { db } = initFirebaseServices();
  if (!db) {
    return { ok: false, message: 'Konfigurasi Firebase belum diinisialisasi.' };
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { ok: true, message: 'Koneksi ke server Firestore aktif dan responsif.' };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return { ok: false, message: 'Klien sedang offline atau konfigurasi database tidak tepat.' };
    }
    // Permission denied on /test/connection means server is reachable and security rules are active!
    if (msg.includes('Missing or insufficient permissions') || msg.includes('PERMISSION_DENIED')) {
      return { ok: true, message: 'Terhubung ke Firestore (Security Rules Aktif).' };
    }
    return { ok: false, message: msg };
  }
}

export async function loginWithGoogle(): Promise<User> {
  const { auth } = initFirebaseServices();
  if (!auth) throw new Error('Firebase Auth belum tersedia.');
  const provider = new GoogleAuthProvider();
  const res = await signInWithPopup(auth, provider);
  return res.user;
}

export async function loginWithEmail(email: string, pass: string): Promise<User> {
  const { auth } = initFirebaseServices();
  if (!auth) throw new Error('Firebase Auth belum tersedia.');
  const res = await signInWithEmailAndPassword(auth, email, pass);
  return res.user;
}

export async function logoutFirebase(): Promise<void> {
  const { auth } = initFirebaseServices();
  if (auth) await signOut(auth);
}

export function subscribeAuth(cb: (user: User | null) => void): () => void {
  const { auth } = initFirebaseServices();
  if (!auth) {
    cb(null);
    return () => {};
  }
  return onAuthStateChanged(auth, cb);
}

/**
 * Strategi Hemat Kuota Firestore:
 * Simpan 3.000+ Master Pelanggan ke dalam dokumen chunk JSON (maks 250 pelanggan/dokumen).
 * Update masterVersion di dokumen meta/app_state.
 */
const CHUNK_SIZE = 250;
const LOCAL_MASTER_VERSION_KEY = 'dee_ar_master_version';
const LOCAL_MASTER_CACHE_KEY = 'dee_ar_customers_v1';

export async function syncCustomersToFirestoreChunks(
  customers: CustomerMaster[],
  settings: AppSettings
): Promise<{ chunksWritten: number; version: number }> {
  const { db, auth } = initFirebaseServices();
  if (!db || !auth?.currentUser) {
    throw new Error('Harus login Firebase terlebih dahulu untuk sinkronisasi Cloud.');
  }
  const ownerUid = auth.currentUser.uid;
  const totalChunks = Math.ceil(customers.length / CHUNK_SIZE) || 1;
  const newVersion = Date.now();

  for (let i = 0; i < totalChunks; i++) {
    const slice = customers.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    const chunkId = `chunk_${i}`;
    try {
      await setDoc(doc(db, 'master_chunks', chunkId), {
        chunkIndex: i,
        updatedAt: new Date().toISOString(),
        ownerUid,
        customersJson: JSON.stringify(slice),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `master_chunks/${chunkId}`);
    }
  }

  try {
    await setDoc(doc(db, 'meta', 'app_state'), {
      masterVersion: newVersion,
      totalChunks,
      ownerUid,
      settingsJson: JSON.stringify(settings),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'meta/app_state');
  }

  localStorage.setItem(LOCAL_MASTER_VERSION_KEY, String(newVersion));
  return { chunksWritten: totalChunks, version: newVersion };
}

/**
 * Strategi Hemat Kuota Firestore saat aplikasi dibuka:
 * Baca meta/app_state (1 read). Hanya tarik ulang master_chunks jika masterVersion di server lebih baru dari localStorage.
 */
export async function fetchCustomersFromFirestoreIfNewer(): Promise<{
  updated: boolean;
  customers?: CustomerMaster[];
  settings?: AppSettings;
  readsUsed: number;
  serverVersion?: number;
}> {
  const { db, auth } = initFirebaseServices();
  if (!db || !auth?.currentUser) {
    return { updated: false, readsUsed: 0 };
  }

  let metaSnap;
  try {
    metaSnap = await getDoc(doc(db, 'meta', 'app_state'));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'meta/app_state');
  }

  if (!metaSnap || !metaSnap.exists()) {
    return { updated: false, readsUsed: 1 };
  }

  const data = metaSnap.data();
  const serverVersion = Number(data.masterVersion || 0);
  const localVersion = Number(localStorage.getItem(LOCAL_MASTER_VERSION_KEY) || 0);
  const parsedSettings: AppSettings | undefined = data.settingsJson
    ? JSON.parse(data.settingsJson)
    : undefined;

  if (serverVersion <= localVersion && localStorage.getItem(LOCAL_MASTER_CACHE_KEY)) {
    return {
      updated: false,
      settings: parsedSettings,
      readsUsed: 1,
      serverVersion,
    };
  }

  // Tarik ulang master_chunks milik ownerUid
  let chunkDocs;
  try {
    const q = query(
      collection(db, 'master_chunks'),
      where('ownerUid', '==', auth.currentUser.uid)
    );
    chunkDocs = await getDocs(q);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'master_chunks');
  }

  const chunks: { idx: number; list: CustomerMaster[] }[] = [];
  chunkDocs.forEach((d) => {
    const cData = d.data();
    try {
      const list = JSON.parse(cData.customersJson || '[]');
      chunks.push({ idx: Number(cData.chunkIndex || 0), list });
    } catch {
      // ignore malformed chunk
    }
  });

  chunks.sort((a, b) => a.idx - b.idx);
  const allCustomers = chunks.flatMap((c) => c.list);
  localStorage.setItem(LOCAL_MASTER_VERSION_KEY, String(serverVersion));

  return {
    updated: true,
    customers: allCustomers,
    settings: parsedSettings,
    readsUsed: 1 + chunkDocs.size,
    serverVersion,
  };
}

export function sanitizeInvoiceId(noFaktur: string): string {
  return noFaktur.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'INV-UNKNOWN';
}

export async function saveInvoiceToFirestore(inv: InvoiceRecord): Promise<void> {
  const { db, auth } = initFirebaseServices();
  if (!db || !auth?.currentUser) return;
  const cleanId = sanitizeInvoiceId(inv.noFaktur);
  const payload: InvoiceRecord = {
    ...inv,
    id: cleanId,
    ownerUid: auth.currentUser.uid,
  };
  try {
    await setDoc(doc(db, 'invoices', cleanId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `invoices/${cleanId}`);
  }
}

export async function saveInvoicesBatchToFirestore(invoices: InvoiceRecord[]): Promise<void> {
  const { db, auth } = initFirebaseServices();
  if (!db || !auth?.currentUser) return;
  const uid = auth.currentUser.uid;

  // Firestore batch limit is 500
  for (let i = 0; i < invoices.length; i += 400) {
    const batch = writeBatch(db);
    const slice = invoices.slice(i, i + 400);
    slice.forEach((inv) => {
      const cleanId = sanitizeInvoiceId(inv.noFaktur);
      const ref = doc(db, 'invoices', cleanId);
      batch.set(ref, { ...inv, id: cleanId, ownerUid: uid });
    });
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'invoices/batch');
    }
  }
}

export async function deleteInvoiceFromFirestore(noFaktur: string): Promise<void> {
  const { db, auth } = initFirebaseServices();
  if (!db || !auth?.currentUser) return;
  const cleanId = sanitizeInvoiceId(noFaktur);
  try {
    await deleteDoc(doc(db, 'invoices', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `invoices/${cleanId}`);
  }
}

export async function fetchInvoicesFromFirestore(): Promise<InvoiceRecord[]> {
  const { db, auth } = initFirebaseServices();
  if (!db || !auth?.currentUser) return [];
  try {
    const q = query(collection(db, 'invoices'), where('ownerUid', '==', auth.currentUser.uid));
    const snap = await getDocs(q);
    const list: InvoiceRecord[] = [];
    snap.forEach((d) => list.push(d.data() as InvoiceRecord));
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'invoices');
  }
}
