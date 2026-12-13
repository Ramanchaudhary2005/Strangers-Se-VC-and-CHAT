import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'

export type ChatMode = 'video' | 'voice' | 'text'
export type Distance = 'anywhere' | '10km' | '50km'
export type Gender = 'all' | 'women' | 'men'
export type SelfGender = 'woman' | 'man' | 'nonbinary' | 'unspecified'
type Preferences = {
  mode: ChatMode
  interests: string[]
  language: string
  distance: Distance
  gender: Gender
  selfGender: SelfGender
  setMode: (mode: ChatMode) => void
  toggleInterest: (interest: string) => void
  setLanguage: (language: string) => void
  setDistance: (distance: Distance) => void
  setGender: (gender: Gender) => void
  setSelfGender: (gender: SelfGender) => void
}

export const usePreferences = create<Preferences>()(persist((set) => ({
  mode: 'video',
  interests: [],
  language: 'English',
  distance: 'anywhere',
  gender: 'all',
  selfGender: 'unspecified',
  setMode: (mode) => set({ mode }),
  toggleInterest: (interest) => set((state) => ({ interests: state.interests.includes(interest) ? state.interests.filter((item) => item !== interest) : [...state.interests, interest] })),
  setLanguage: (language) => set({ language }),
  setDistance: (distance) => set({ distance }),
  setGender: (gender) => set({ gender }),
  setSelfGender: (selfGender) => set({ selfGender }),
}), { name: 'strangerly-preferences', storage: createJSONStorage(() => localStorage), partialize: (state) => ({ mode: state.mode, interests: state.interests, language: state.language, distance: state.distance, gender: state.gender, selfGender: state.selfGender }) }))
