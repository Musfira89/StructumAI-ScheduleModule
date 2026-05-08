import axios from "axios";

const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const LOGIN_URL = (process.env.NEXT_PUBLIC_APP_URL ?? "") + "/login";

const api = axios.create({
  baseURL: BASE_PATH,
  withCredentials: true,
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401 && typeof window !== "undefined") {
      window.location.href = LOGIN_URL;
    }
    return Promise.reject(error);
  }
);

export default api;
