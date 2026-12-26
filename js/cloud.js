import { MAX_PHOTOS_PER_PAGE, normalizeDecorations, photoList, toPhoto } from "./storage.js";

const BUCKET = "little-wins-images";
const SDK_URL = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js";
const newId = () => globalThis.crypto?.randomUUID?.()
  || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
const photoKey = (id, index) => `${id}:${index}`;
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
  const photos = Array.isArray(row.photos)
    ? row.photos.map((photo) => ({ image: photo.path || photo.image, width: photo.width, height: photo.height }))
      .filter((photo) => photo.image)
    : [];
  if (!photos.length && row.image_path) photos.push({ image: row.image_path, width: row.width, height: row.height });
  const first = photos[0];
  return {
    id: row.id,
    createdAt: row.created_at,
    kind: row.kind,
    text: row.text || "",
    decorations: normalizeDecorations(row.decorations),
    ...(photos.length ? { photos } : {}),
    image: first?.image || null,
    width: first?.width || null,
    height: first?.height || null,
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
  const blobsCache = new Map(), urls = new Map();
  const images = client.storage.from(BUCKET);

  async function upload(id, blob) {
    const prepared = await toPhoto(blob);
    const path = `${diaryId}/${id}/${newId()}.${extension(prepared.png.type)}`;
    unwrap(await images.upload(path, prepared.png, { contentType: prepared.png.type, upsert: false }));
    return { path, width: prepared.width, height: prepared.height, blob: prepared.png };
  }

  async function removeUploaded(paths, cause) {
    const { error } = await images.remove(paths);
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
    async add({ kind, text, blob, blobs: inputBlobs, createdAt, decorations }) {
      const id = newId();
      const inputs = Array.isArray(inputBlobs) ? inputBlobs : blob ? [blob] : [];
      if (inputs.length > MAX_PHOTOS_PER_PAGE) throw new Error(`cada página admite hasta ${MAX_PHOTOS_PER_PAGE} fotos`);
      const uploaded = [];
      try {
        for (const input of inputs) uploaded.push(await upload(id, input));
      } catch (error) {
        if (uploaded.length) await removeUploaded(uploaded.map((photo) => photo.path), error);
        throw error;
      }
      const photos = uploaded.map(({ path, width, height }) => ({ path, width, height }));
      const first = photos[0];
      const row = {
        id,
        diary_id: diaryId,
        created_at: createdAt || new Date().toISOString(),
        kind,
        text: text || "",
        decorations: normalizeDecorations(decorations),
        image_path: first?.path || null,
        width: first?.width || null,
        height: first?.height || null,
        photos,
      };
      const { data, error } = await client.from("wins").insert(row).select("*").single();
      if (error) {
        if (uploaded.length) await removeUploaded(uploaded.map((photo) => photo.path), error);
        throw error;
      }
      uploaded.forEach((photo, i) => blobsCache.set(photoKey(id, i), photo.blob));
      return fromRow(data);
    },
    async appendPhotos(win, blobsToAdd) {
      const current = photoList(win), inputs = Array.from(blobsToAdd || []);
      if (current.length + inputs.length > MAX_PHOTOS_PER_PAGE)
        throw new Error(`cada página admite hasta ${MAX_PHOTOS_PER_PAGE} fotos`);
      if (!inputs.length) return win;
      const uploaded = [];
      try {
        for (const input of inputs) uploaded.push(await upload(win.id, input));
      } catch (error) {
        if (uploaded.length) await removeUploaded(uploaded.map((photo) => photo.path), error);
        throw error;
      }
      const photos = [
        ...current.map((photo) => ({ path: photo.image, width: photo.width, height: photo.height })),
        ...uploaded.map(({ path, width, height }) => ({ path, width, height })),
      ];
      const first = photos[0];
      let result;
      try {
        result = await client.from("wins")
          .update({ image_path: first?.path || null, width: first?.width || null, height: first?.height || null, photos })
          .eq("id", win.id)
          .eq("diary_id", diaryId)
          .select("*")
          .single();
      } catch (error) {
        await removeUploaded(uploaded.map((photo) => photo.path), error);
      }
      if (result.error) await removeUploaded(uploaded.map((photo) => photo.path), result.error);
      Object.assign(win, fromRow(result.data));
      uploaded.forEach((photo, i) => blobsCache.set(photoKey(win.id, current.length + i), photo.blob));
      return win;
    },
    async update(win, patch) {
      const values = {};
      if (Object.hasOwn(patch, "text")) values.text = patch.text;
      if (Object.hasOwn(patch, "createdAt")) values.created_at = patch.createdAt;
      if (Object.hasOwn(patch, "decorations")) values.decorations = normalizeDecorations(patch.decorations);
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
      const previous = photoList(win);
      const photos = [
        { path: image.path, width: image.width, height: image.height },
        ...previous.slice(1).map((photo) => ({ path: photo.image, width: photo.width, height: photo.height })),
      ];
      const { data, error } = await client.from("wins")
        .update({ image_path: image.path, width: image.width, height: image.height, photos })
        .eq("id", win.id)
        .eq("diary_id", diaryId)
        .select("*")
        .single();
      if (error) await removeUploaded([image.path], error);
      Object.assign(win, fromRow(data));
      blobsCache.set(photoKey(win.id, 0), image.blob);
      const key = photoKey(win.id, 0), oldUrl = urls.get(key);
      if (oldUrl) URL.revokeObjectURL(oldUrl);
      urls.delete(key);
      if (previous[0]?.image) {
        const { error: removeError } = await images.remove([previous[0].image]);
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
      for (const [i] of photoList(win).entries()) {
        const key = photoKey(win.id, i), url = urls.get(key);
        if (url) URL.revokeObjectURL(url);
        urls.delete(key);
        blobsCache.delete(key);
      }
      const paths = photoList(win).map((photo) => photo.image).filter(Boolean);
      if (paths.length) {
        const { error } = await images.remove(paths);
        if (error) throw new Error(`El logro se quitó, pero no se pudieron borrar sus imágenes: ${error.message}`);
      }
    },
    async blob(win, index = 0) {
      const photo = photoList(win)[index];
      if (!photo?.image) return null;
      const key = photoKey(win.id, index);
      if (!blobsCache.has(key)) blobsCache.set(key, unwrap(await images.download(photo.image)));
      return blobsCache.get(key);
    },
    async url(win, index = 0) {
      const photo = photoList(win)[index];
      if (!photo?.image) return null;
      const key = photoKey(win.id, index);
      if (!urls.has(key)) urls.set(key, URL.createObjectURL(await this.blob(win, index)));
      return urls.get(key);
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
            for (let i = 0; i < MAX_PHOTOS_PER_PAGE; i++) {
              const key = photoKey(id, i), url = urls.get(key);
              if (url) URL.revokeObjectURL(url);
              urls.delete(key);
              blobsCache.delete(key);
            }
          }
          onChange(payload);
        })
        .subscribe();
      return () => client.removeChannel(channel);
    },
  };
}
