import { toPhoto } from "./storage.js";

const BUCKET = "little-wins-images";
const SDK_URL = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js";
const newId = () => globalThis.crypto?.randomUUID?.()
  || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
let sdkPromise = null;

function loadSdk() {
  if (globalThis.supabase?.createClient) return Promise.resolve(globalThis.supabase);
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SDK_URL;
      script.crossOrigin = "anonymous";
      script.integrity = "sha384-8iyj9fdzaHyaEbnrpV+/XO7DfQDpyCLUCXjvf8ZUSCdo2V6Tl2aFEkgp+PKsaN+p";
      script.onload = () => globalThis.supabase?.createClient
        ? resolve(globalThis.supabase)
        : reject(new Error("no se pudo cargar el cliente de sincronización"));
      script.onerror = () => reject(new Error("no se pudo cargar el cliente de sincronización"));
      document.head.append(script);
    }).catch((error) => {
      sdkPromise = null;
      throw error;
    });
  }
  return sdkPromise;
}

export async function connectSupabase(url, anonKey) {
  if (!url || !anonKey) throw new Error("faltan la URL y la clave pública de Supabase");
  const sdk = await loadSdk();
  return sdk.createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
}

function unwrap({ data, error }) {
  if (error) throw error;
  return data;
}

function fromRow(row) {
  return {
    id: row.id,
    createdAt: row.created_at,
    kind: row.kind,
    text: row.text || "",
    image: row.image_path,
    width: row.width,
    height: row.height,
    authorId: row.author_id,
  };
}

function extension(type) {
  if (type === "image/png") return "png";
  if (type === "image/webp") return "webp";
  return "jpg";
}

export async function findDiary(client, userId) {
  const data = unwrap(await client.from("diary_members")
    .select("diary_id, diaries(name)")
    .eq("user_id", userId)
    .limit(1)
    .maybeSingle());
  if (!data) return null;
  const diary = Array.isArray(data.diaries) ? data.diaries[0] : data.diaries;
  return { id: data.diary_id, name: diary?.name || "diario compartido" };
}

export async function createDiary(client, name) {
  return unwrap(await client.rpc("create_shared_diary", { p_name: name }));
}

function inviteCode() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function createInvite(client, diaryId) {
  const code = inviteCode();
  unwrap(await client.rpc("create_diary_invite", { p_diary_id: diaryId, p_code: code }));
  return code;
}

export async function joinDiary(client, code) {
  return unwrap(await client.rpc("join_shared_diary", { p_code: code.trim() }));
}

export function cloudStorage(client, diaryId) {
  const blobs = new Map(), urls = new Map();
  const images = client.storage.from(BUCKET);

  async function upload(id, blob) {
    const prepared = await toPhoto(blob);
    const path = `${diaryId}/${id}/${newId()}.${extension(prepared.png.type)}`;
    unwrap(await images.upload(path, prepared.png, { contentType: prepared.png.type, upsert: false }));
    return { path, width: prepared.width, height: prepared.height, blob: prepared.png };
  }

  async function removeUploaded(path, cause) {
    const { error } = await images.remove([path]);
    if (error) throw new Error(`${cause.message || cause}; tampoco se pudo limpiar la imagen: ${error.message || error}`);
    throw cause;
  }

  return {
    kind: "cloud",
    async list() {
      const rows = unwrap(await client.from("wins")
        .select("*")
        .eq("diary_id", diaryId)
        .order("created_at", { ascending: true }));
      return rows.map(fromRow);
    },
    async add({ kind, text, blob, createdAt }) {
      const id = newId();
      const image = blob ? await upload(id, blob) : null;
      const row = {
        id,
        diary_id: diaryId,
        created_at: createdAt || new Date().toISOString(),
        kind,
        text: text || "",
        image_path: image?.path || null,
        width: image?.width || null,
        height: image?.height || null,
      };
      const { data, error } = await client.from("wins").insert(row).select("*").single();
      if (error) {
        if (image) await removeUploaded(image.path, error);
        throw error;
      }
      if (image) blobs.set(id, image.blob);
      return fromRow(data);
    },
    async update(win, patch) {
      const values = {};
      if (Object.hasOwn(patch, "text")) values.text = patch.text;
      if (Object.hasOwn(patch, "createdAt")) values.created_at = patch.createdAt;
      const data = unwrap(await client.from("wins")
        .update(values)
        .eq("id", win.id)
        .eq("diary_id", diaryId)
        .select("*")
        .single());
      Object.assign(win, fromRow(data));
      return win;
    },
    async replaceImage(win, blob) {
      const image = await upload(win.id, blob);
      const { data, error } = await client.from("wins")
        .update({ image_path: image.path, width: image.width, height: image.height })
        .eq("id", win.id)
        .eq("diary_id", diaryId)
        .select("*")
        .single();
      if (error) await removeUploaded(image.path, error);
      const previous = win.image;
      Object.assign(win, fromRow(data));
      blobs.set(win.id, image.blob);
      const oldUrl = urls.get(win.id);
      if (oldUrl) URL.revokeObjectURL(oldUrl);
      urls.delete(win.id);
      if (previous) {
        const { error: removeError } = await images.remove([previous]);
        if (removeError) throw new Error(`La nueva imagen se guardó, pero no se pudo retirar la anterior: ${removeError.message}`);
      }
      return win;
    },
    async remove(win) {
      const data = unwrap(await client.from("wins")
        .delete()
        .eq("id", win.id)
        .eq("diary_id", diaryId)
        .select("id")
        .maybeSingle());
      if (!data) throw new Error("no se encontró el logro o ya no tienes acceso");
      const url = urls.get(win.id);
      if (url) URL.revokeObjectURL(url);
      urls.delete(win.id);
      blobs.delete(win.id);
      if (win.image) {
        const { error } = await images.remove([win.image]);
        if (error) throw new Error(`El logro se quitó, pero no se pudo borrar su imagen: ${error.message}`);
      }
    },
    async blob(win) {
      if (!win.image) return null;
      if (!blobs.has(win.id)) blobs.set(win.id, unwrap(await images.download(win.image)));
      return blobs.get(win.id);
    },
    async url(win) {
      if (!win.image) return null;
      if (!urls.has(win.id)) urls.set(win.id, URL.createObjectURL(await this.blob(win)));
      return urls.get(win.id);
    },
    subscribe(onChange) {
      const channel = client.channel(`wins:${diaryId}`)
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "wins",
          filter: `diary_id=eq.${diaryId}`,
        }, (payload) => {
          const id = payload.new?.id || payload.old?.id;
          if (id) {
            blobs.delete(id);
            const url = urls.get(id);
            if (url) URL.revokeObjectURL(url);
            urls.delete(id);
          }
          onChange(payload);
        })
        .subscribe();
      return () => client.removeChannel(channel);
    },
  };
}
