const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");
const { isValidUuid } = require("../../../shared/validators/submission-input.validator");
async function connectAuthStore(uri) {
  const connection = mongoose.createConnection(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await connection.asPromise();
    const userSchema = new mongoose.Schema({
      _id: { type: String, default: randomUUID },
      email: { type: String, required: true, unique: true, maxlength: 254 },
      name: { type: String, required: true, maxlength: 60 },
      passwordSalt: { type: String, required: true, select: false }, passwordHash: { type: String, required: true, select: false },
      passwordVersion: { type: Number, required: true, select: false }
    }, { timestamps: true, bufferCommands: false });
    const sessionSchema = new mongoose.Schema({
      _id: { type: String, match: /^[0-9a-f]{64}$/ }, userId: { type: String, required: true, validate: isValidUuid, index: true },
      expiresAt: { type: Date, required: true, index: { expires: 0 } }
    }, { timestamps: true, bufferCommands: false });
    const User = connection.model("User", userSchema), Session = connection.model("Session", sessionSchema);
    await Promise.all([User.init(), Session.init()]);
    return { connection, User, Session, close: () => connection.close() };
  } catch (error) { await connection.close(); throw error; }
}
module.exports = { connectAuthStore };
