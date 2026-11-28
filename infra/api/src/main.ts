// Cloud Run entry point: real Firestore and Firebase Auth.
import { firebaseVerifier } from "./auth";
import { createApp } from "./server";
import { aiLogicGenerate } from "./recipe";
import { firestoreStore } from "./store";

const PORT = Number(process.env.PORT ?? 8080);
const app = createApp({ store: await firestoreStore(), verify: await firebaseVerifier(), generate: aiLogicGenerate });
app.listen(PORT, () => console.log(JSON.stringify({ severity: "INFO", message: `listening on ${PORT}`, revision: process.env.K_REVISION ?? "local" })));
