// Local worker for the Closebrief GLBs. The build bakes transforms
// into indexed triangular meshes, with only positions and normals.
importScripts("draco_decoder.js");
const moduleReady = DracoDecoderModule();
onmessage = async ({ data: { id, file } }) => {
  try {
    const [d, bytes] = await Promise.all([
      moduleReady,
      fetch(file + ".glb?v=11").then((r) => {
        if (!r.ok) throw Error("Folio unavailable");
        return r.arrayBuffer();
      })
    ]);
    const length = new DataView(bytes).getUint32(12, true);
    const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length)));
    const transfer = [];
    const parts = doc.meshes.map((mesh) => {
      const ext = mesh.primitives[0].extensions.KHR_draco_mesh_compression;
      const view = doc.bufferViews[ext.bufferView];
      const data = new Int8Array(bytes, 28 + length + (view.byteOffset || 0), view.byteLength);
      const decoder = new d.Decoder(),
        buffer = new d.DecoderBuffer(),
        out = new d.Mesh();
      try {
        buffer.Init(data, data.length);
        if (!decoder.DecodeBufferToMesh(buffer, out).ok()) throw Error("Invalid mesh");
        const part = { name: mesh.name };
        for (const key of ["POSITION", "NORMAL"]) {
          const attr = decoder.GetAttributeByUniqueId(out, ext.attributes[key]);
          const values = new d.DracoFloat32Array();
          decoder.GetAttributeFloatForAllPoints(out, attr, values);
          part[key] = Float32Array.from({ length: values.size() }, (_, i) => values.GetValue(i));
          d.destroy(values);
        }
        part.indices = new Uint32Array(out.num_faces() * 3);
        const face = new d.DracoInt32Array();
        for (let i = 0; i < out.num_faces(); i++) {
          decoder.GetFaceFromMesh(out, i, face);
          for (let j = 0; j < 3; j++) part.indices[i * 3 + j] = face.GetValue(j);
        }
        d.destroy(face);
        transfer.push(part.indices.buffer, part.POSITION.buffer, part.NORMAL.buffer);
        return part;
      } finally {
        d.destroy(buffer);
        d.destroy(out);
        d.destroy(decoder);
      }
    });
    postMessage({ id, parts }, transfer);
  } catch (e) {
    postMessage({ id, error: String(e) });
  }
};
