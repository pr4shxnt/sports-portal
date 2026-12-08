import mongoose, { Schema } from "mongoose";

// Kept separately from deleted membership accounts to prevent stale mailing
// lists and invitations from contacting former members. OTPs are exempt.
const EmailSuppressionSchema = new Schema({
  email: { type: String, required: true, unique: true, trim: true, lowercase: true },
});

export default mongoose.model("EmailSuppression", EmailSuppressionSchema);
