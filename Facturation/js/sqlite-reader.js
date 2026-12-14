/* =====================================================================
   Lecteur SQLite minimal, en lecture seule, sans dépendance.
   Sert à lire la base de « Suivi de temps » (%APPDATA%\SuiviTemps\suivitemps.db)
   directement dans le navigateur, sans rien modifier.
   Gère : pages de table (feuilles + nœuds internes), pages de débordement,
   enregistrements (tous types SQLite), colonnes ajoutées par ALTER TABLE.
   ===================================================================== */
(function (global) {
  "use strict";

  function SQLiteReader(arrayBuffer) {
    this.u8 = new Uint8Array(arrayBuffer);
    this.dv = new DataView(arrayBuffer);
    var magic = new TextDecoder("latin1").decode(this.u8.subarray(0, 15));
    if (magic !== "SQLite format 3") throw new Error("Ce fichier n'est pas une base SQLite.");
    var ps = this.dv.getUint16(16);
    this.pageSize = ps === 1 ? 65536 : ps;
    this.usable = this.pageSize - this.u8[20];
    if (this.dv.getUint32(56) > 1) throw new Error("Encodage de base non pris en charge (UTF-16).");
    this.text = new TextDecoder("utf-8");
    this.schema = this._readSchema();
  }

  SQLiteReader.prototype._varint = function (pos) {
    var u8 = this.u8, v = 0;
    for (var i = 0; i < 8; i++) {
      var b = u8[pos + i];
      v = v * 128 + (b & 0x7f);
      if (!(b & 0x80)) return [v, i + 1];
    }
    return [v * 256 + u8[pos + 8], 9];
  };

  /* Parcourt un arbre de table et appelle cb(rowid, payload) pour chaque ligne. */
  SQLiteReader.prototype._walk = function (page, cb, depth) {
    if ((depth || 0) > 64) throw new Error("Base corrompue (arbre trop profond).");
    var base = (page - 1) * this.pageSize;
    var hdr = page === 1 ? base + 100 : base;
    var type = this.u8[hdr];
    var n = this.dv.getUint16(hdr + 3);
    var ptrs = hdr + (type === 0x05 ? 12 : 8);
    var i, cell;
    if (type === 0x05) {
      for (i = 0; i < n; i++) {
        cell = base + this.dv.getUint16(ptrs + i * 2);
        this._walk(this.dv.getUint32(cell), cb, (depth || 0) + 1);
      }
      this._walk(this.dv.getUint32(hdr + 8), cb, (depth || 0) + 1);
    } else if (type === 0x0d) {
      for (i = 0; i < n; i++) {
        cell = base + this.dv.getUint16(ptrs + i * 2);
        var a = this._varint(cell), size = a[0]; cell += a[1];
        var b = this._varint(cell), rowid = b[0]; cell += b[1];
        cb(rowid, this._payload(cell, size));
      }
    } else {
      throw new Error("Type de page inattendu (" + type + ").");
    }
  };

  /* Reconstitue le contenu d'une cellule, y compris les pages de débordement. */
  SQLiteReader.prototype._payload = function (pos, size) {
    var U = this.usable, X = U - 35;
    if (size <= X) return this.u8.subarray(pos, pos + size);
    var M = Math.floor((U - 12) * 32 / 255) - 23;
    var K = M + ((size - M) % (U - 4));
    var local = K <= X ? K : M;
    var out = new Uint8Array(size);
    out.set(this.u8.subarray(pos, pos + local), 0);
    var off = local, next = this.dv.getUint32(pos + local), guard = 0;
    while (next && off < size && guard++ < 1e6) {
      var base = (next - 1) * this.pageSize;
      var len = Math.min(U - 4, size - off);
      out.set(this.u8.subarray(base + 4, base + 4 + len), off);
      off += len;
      next = this.dv.getUint32(base);
    }
    return out;
  };

  /* Décode un enregistrement SQLite en tableau de valeurs. */
  SQLiteReader.prototype._record = function (p) {
    var dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
    var h = this._varintIn(p, 0), hdrSize = h[0], pos = h[1];
    var types = [];
    while (pos < hdrSize) { var t = this._varintIn(p, pos); types.push(t[0]); pos += t[1]; }
    var vals = [], d = hdrSize;
    for (var i = 0; i < types.length; i++) {
      var st = types[i], v = null;
      switch (st) {
        case 0: v = null; break;
        case 1: v = dv.getInt8(d); d += 1; break;
        case 2: v = dv.getInt16(d); d += 2; break;
        case 3: v = (dv.getInt8(d) << 16) | (p[d + 1] << 8) | p[d + 2]; d += 3; break;
        case 4: v = dv.getInt32(d); d += 4; break;
        case 5: v = dv.getInt16(d) * 4294967296 + dv.getUint32(d + 2); d += 6; break;
        case 6: v = Number(dv.getBigInt64(d)); d += 8; break;
        case 7: v = dv.getFloat64(d); d += 8; break;
        case 8: v = 0; break;
        case 9: v = 1; break;
        default:
          if (st >= 12 && st % 2 === 0) { var bl = (st - 12) / 2; v = p.slice(d, d + bl); d += bl; }
          else if (st >= 13) { var tl = (st - 13) / 2; v = this.text.decode(p.subarray(d, d + tl)); d += tl; }
      }
      vals.push(v);
    }
    return vals;
  };

  SQLiteReader.prototype._varintIn = function (p, pos) {
    var v = 0;
    for (var i = 0; i < 8; i++) {
      var b = p[pos + i];
      v = v * 128 + (b & 0x7f);
      if (!(b & 0x80)) return [v, i + 1];
    }
    return [v * 256 + p[pos + 8], 9];
  };

  SQLiteReader.prototype._readSchema = function () {
    var self = this, tables = {};
    this._walk(1, function (rowid, payload) {
      var r = self._record(payload); // type, name, tbl_name, rootpage, sql
      if (r[0] === "table" && r[3]) tables[String(r[1]).toLowerCase()] = { root: r[3], cols: parseColumns(r[4] || "") };
    });
    return tables;
  };

  /* Extrait les noms de colonnes (et l'alias de rowid) d'un CREATE TABLE. */
  function parseColumns(sql) {
    var open = sql.indexOf("("), close = sql.lastIndexOf(")");
    var body = sql.slice(open + 1, close), parts = [], depth = 0, cur = "";
    for (var i = 0; i < body.length; i++) {
      var c = body[i];
      if (c === "(") depth++;
      if (c === ")") depth--;
      if (c === "," && depth === 0) { parts.push(cur); cur = ""; } else cur += c;
    }
    parts.push(cur);
    var cols = [];
    parts.forEach(function (raw) {
      var def = raw.trim();
      if (!def || /^(primary|unique|foreign|check|constraint)\b/i.test(def)) return;
      var name = def.match(/^["`\[]?([^"`\]\s]+)["`\]]?/)[1];
      cols.push({ name: name, rowidAlias: /^\S+\s+integer\s+primary\s+key/i.test(def) });
    });
    return cols;
  }

  SQLiteReader.prototype.hasTable = function (name) { return !!this.schema[name.toLowerCase()]; };

  /* Renvoie toutes les lignes d'une table sous forme d'objets { colonne: valeur }. */
  SQLiteReader.prototype.all = function (name) {
    var t = this.schema[name.toLowerCase()];
    if (!t) throw new Error("Table « " + name + " » introuvable.");
    var self = this, rows = [];
    this._walk(t.root, function (rowid, payload) {
      var vals = self._record(payload), o = {};
      t.cols.forEach(function (c, i) {
        o[c.name] = c.rowidAlias ? rowid : (i < vals.length ? vals[i] : null);
      });
      rows.push(o);
    });
    return rows;
  };

  global.SQLiteReader = SQLiteReader;
})(window);
