// Archivio locale degli annunci pubblicati con CronoBridge.
// In DuoFind questo archivio resta sul computer (DuoFind Remote non lo usa): la sincronizzazione con Supabase
// (database online) presente in CronoBridge 4.2 e stata rimossa, insieme al
// collegamento predefinito che inviava dati e foto a un server esterno.
(function () {
  const ARCHIVE_KEY = "cronoBridgeArchiveItems";

  function archiveExternalKey(item = {}, platform = "marketplace", index = 0) {
    return [
      platform,
      item.key || item.itemId || item.itemNumber || "",
      item.title || "",
      index
    ].map(value => String(value || "").trim().toLowerCase()).join("|");
  }

  function normalizeArchiveRecord(item = {}, context = {}) {
    const platform = context.platform || item.targetPlatform || "marketplace";
    const completedAt = context.completedAt || item.completedAt || new Date().toISOString();
    const parametri = item.parametri && typeof item.parametri === "object" ? item.parametri : {};
    const categoryPath = Array.isArray(item.categoryPath) ? item.categoryPath : normalizeCategoryPath(item.sourceCategory || parametri.categoryFinal || "");
    return {
      id: context.id || archiveExternalKey(item, platform, context.index || 0),
      external_key: context.id || archiveExternalKey(item, platform, context.index || 0),
      platform,
      status: context.status || item.status || "published",
      title: item.title || parametri.title || "",
      description: item.description || parametri.description || "",
      price: item.price || item.originalPrice || parametri.price || "",
      original_price: item.originalPrice || item.price || parametri.price || "",
      currency: parametri.currency || "EUR",
      category_path: categoryPath,
      category_final: parametri.categoryFinal || categoryPath.join(" > "),
      condition: item.vintedCondition || item.sourceCondition || parametri.condition || "",
      brand: parametri.brand || "",
      size: parametri.size || "",
      color: parametri.color || "",
      material: parametri.material || "",
      package_size: parametri.packageSize || "",
      source_url: item.ebayUrl || item.itemUrl || "",
      listing_url: context.listingUrl || location.href || "",
      image_urls: item.imageUrls || item.pictureUrls || [],
      archive_image_keys: item.archiveImageKeys || [],
      parametri,
      metadata: {
        key: item.key || "",
        itemId: item.itemId || item.itemNumber || "",
        sourceCategory: item.sourceCategory || "",
        sourceCondition: item.sourceCondition || "",
        priceMode: item.priceMode || "",
        lastReport: item.lastReport || null,
        lastCategoryDetailsReport: item.lastCategoryDetailsReport || null,
        catalogId: parametri.catalogId || "",
        statusId: parametri.statusId || "",
        sizeId: parametri.sizeId || "",
        colorIds: parametri.colorIds || "",
        packageSizeId: parametri.packageSizeId || "",
        videoGameRatingId: parametri.videoGameRatingId || "",
        isbn: parametri.isbn || ""
      },
      published_at: completedAt,
      created_at: item.createdAt || completedAt,
      updated_at: new Date().toISOString()
    };
  }

  async function saveArchiveRecord(item = {}, context = {}) {
    const record = normalizeArchiveRecord(item, context);
    const saved = await chrome.storage.local.get([ARCHIVE_KEY]);
    const archive = Array.isArray(saved[ARCHIVE_KEY]) ? saved[ARCHIVE_KEY] : [];
    const index = archive.findIndex(entry => entry.external_key === record.external_key || entry.id === record.id);
    if (index >= 0) archive[index] = { ...archive[index], ...record };
    else archive.unshift(record);
    archive.sort((a, b) => String(b.published_at || b.updated_at).localeCompare(String(a.published_at || a.updated_at)));
    await chrome.storage.local.set({ [ARCHIVE_KEY]: archive });
    return { ok: true, local: true };
  }

  async function getArchiveRecords() {
    const saved = await chrome.storage.local.get([ARCHIVE_KEY]);
    const archive = Array.isArray(saved[ARCHIVE_KEY]) ? saved[ARCHIVE_KEY] : [];
    return archive.sort((a, b) => String(b.published_at || b.updated_at).localeCompare(String(a.published_at || a.updated_at)));
  }

  function normalizeCategoryPath(value) {
    if (Array.isArray(value)) return value.map(part => String(part || "").trim()).filter(Boolean);
    return String(value || "").split(/\s*(?:>|->|\/|\|)\s*/).map(part => part.trim()).filter(Boolean);
  }

  window.CronoBridgeArchive = {
    ARCHIVE_KEY,
    saveArchiveRecord,
    getArchiveRecords,
    normalizeArchiveRecord
  };
})();
