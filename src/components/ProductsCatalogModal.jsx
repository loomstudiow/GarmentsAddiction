import React, { useState } from 'react';
import { X, Sparkles, Check, ChevronDown, ChevronRight, ArrowRight, Play, ExternalLink, ShieldCheck } from 'lucide-react';
import { getAssetUrl } from '../utils/assets';

export const GARMENT_PRODUCTS = [
  {
    id: 'oversized_tee',
    title: 'OVERSIZED T-SHIRT STUDIO',
    badge: 'STUDIO READY',
    badgeType: 'studio',
    category: 'Tops',
    description: 'Heavyweight streetwear oversized drop-shoulder t-shirt with wider torso, dropped shoulders, and loose drape.',
    features: ['Streetwear Drop-Shoulder', 'Wider Boxy Silhouette', 'Elongated Loose Sleeves', '280 GSM Heavyweight Cotton'],
    imageBg: 'from-blue-900/30 to-indigo-950/40',
    popular: true
  },
  {
    id: 'hoodie',
    title: 'OVERSIZED HOODIE STUDIO',
    badge: 'STUDIO READY',
    badgeType: 'studio',
    category: 'Outerwear',
    description: 'Heavyweight streetwear hoodie featuring a draped double-layer 3D hood, front kangaroo pocket, and ribbed cuffs.',
    features: ['3D Draped Hood', 'Kangaroo Pocket', '4K & 60fps Video', '420 GSM Heavyweight Fleece'],
    imageBg: 'from-purple-900/30 to-slate-950/40',
    popular: true
  }
];

export function ProductsCatalogModal({
  isOpen,
  onClose,
  currentGarmentType,
  onSelectGarment,
  onGetStarted
}) {
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [versionTab, setVersionTab] = useState('v2');

  if (!isOpen) return null;

  const categories = ['All', 'Tops', 'Outerwear'];
  const filteredProducts = selectedCategory === 'All'
    ? GARMENT_PRODUCTS
    : GARMENT_PRODUCTS.filter(p => p.category === selectedCategory);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 dark:bg-black/80 backdrop-blur-md animate-fadeIn overflow-y-auto">
      <div className="relative w-full max-w-6xl max-h-[92vh] bg-white dark:bg-studio-950 border border-gray-200 dark:border-studio-800 rounded-3xl shadow-2xl flex flex-col overflow-hidden text-gray-900 dark:text-white my-auto">
        
        {/* Modal Top Header */}
        <div className="p-6 border-b border-gray-200 dark:border-studio-850 flex items-center justify-between bg-gray-50/80 dark:bg-studio-900/60 backdrop-blur-md sticky top-0 z-20">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-brand-500 animate-pulse" />
              <h2 className="text-xl font-extrabold tracking-tight text-gray-900 dark:text-white">Convert your 2D Designs to 3D</h2>
            </div>
            
            {/* Version Switcher */}
            <div className="hidden sm:flex items-center bg-gray-100 dark:bg-studio-850 p-1 rounded-xl border border-gray-200 dark:border-studio-700/60 text-xs">
              <button
                onClick={() => setVersionTab('v1')}
                className={`px-3 py-1 rounded-lg font-semibold transition-all ${
                  versionTab === 'v1' ? 'bg-white text-black shadow' : 'text-gray-600 dark:text-studio-400 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                Version 1
              </button>
              <button
                onClick={() => setVersionTab('v2')}
                className={`px-3 py-1 rounded-lg font-semibold transition-all ${
                  versionTab === 'v2' ? 'bg-brand-500 text-white shadow-glow-brand' : 'text-gray-600 dark:text-studio-400 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                Version 2 (Active)
              </button>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                onClose();
                if (onGetStarted) onGetStarted();
              }}
              className="px-4 py-2 rounded-full bg-gradient-to-r from-brand-500 to-indigo-600 hover:from-brand-600 hover:to-indigo-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-glow-brand transition-all active:scale-95"
            >
              <span>GET STARTED</span>
              <ArrowRight className="size-3.5" />
            </button>
            
            <button
              onClick={onClose}
              className="p-2 rounded-full bg-gray-100 dark:bg-studio-850 hover:bg-gray-200 dark:hover:bg-studio-800 text-gray-500 dark:text-studio-400 hover:text-gray-900 dark:hover:text-white transition-colors"
              title="Close Products Modal"
            >
              <X className="size-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-10 custom-scrollbar">
          
          {/* Subtitle & Filter Pills */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <p className="text-sm text-gray-600 dark:text-studio-300">
                Select one of our blanks, add your designs, and export video loops and 4K snapshots.
              </p>
              <p className="text-xs text-brand-600 dark:text-brand-accent mt-1 flex items-center gap-1.5 font-medium">
                <ShieldCheck className="size-3.5" />
                All garment types unlocked with exterior-only graphic reflection.
              </p>
            </div>

            {/* Category Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all ${
                    selectedCategory === cat
                      ? 'bg-brand-500 text-white shadow-glow-brand'
                      : 'bg-gray-100 dark:bg-studio-850 text-gray-600 dark:text-studio-400 hover:bg-gray-200 dark:hover:bg-studio-800 hover:text-gray-900 dark:hover:text-white border border-gray-200 dark:border-studio-800'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Garments Product Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredProducts.map((product) => {
              const isCurrent = currentGarmentType === product.id;

              return (
                <div
                  key={product.id}
                  className={`group relative rounded-2xl bg-gray-50 dark:bg-studio-900 border transition-all duration-300 flex flex-col justify-between overflow-hidden ${
                    isCurrent
                      ? 'border-brand-500 ring-2 ring-brand-500/30 shadow-glow-brand'
                      : 'border-gray-200 dark:border-studio-800 hover:border-gray-300 dark:hover:border-studio-700 hover:bg-gray-100/70 dark:hover:bg-studio-850'
                  }`}
                >
                  {/* Top Card Image & Badge */}
                  <div className={`relative h-44 bg-gradient-to-br from-gray-100 to-gray-200/70 dark:${product.imageBg} p-4 flex flex-col justify-between overflow-hidden`}>
                    <div className="flex items-center justify-between">
                      <span
                        className={`text-[10px] font-extrabold px-2.5 py-1 rounded-full uppercase tracking-wider ${
                          product.badgeType === 'default'
                            ? 'bg-emerald-500 text-black'
                            : 'bg-brand-500 text-white shadow-glow-brand'
                        }`}
                      >
                        {product.badge}
                      </span>

                      {isCurrent && (
                        <span className="text-[10px] font-bold bg-white text-black px-2 py-0.5 rounded-full flex items-center gap-1 shadow-xs">
                          <Check className="size-3 text-emerald-600" />
                          ACTIVE
                        </span>
                      )}
                    </div>

                    {/* Garment Official High-Res Thumbnail */}
                    <div className="flex items-center justify-center py-1 h-28">
                      <img
                        src={getAssetUrl(`/garments/${product.id}.png`)}
                        alt={product.title}
                        className="h-full object-contain filter drop-shadow-2xl group-hover:scale-110 transition-transform duration-300 pointer-events-none"
                      />
                    </div>

                    <div className="text-[11px] text-gray-500 dark:text-studio-400 font-mono flex items-center justify-between">
                      <span>{product.category}</span>
                      <span>16 Morphs • 60 FPS</span>
                    </div>
                  </div>

                  {/* Card Content */}
                  <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                    <div>
                      <h3 className="text-sm font-extrabold tracking-wide text-gray-900 dark:text-white group-hover:text-brand-600 dark:group-hover:text-brand-accent transition-colors">
                        {product.title}
                      </h3>
                      <p className="text-xs text-gray-600 dark:text-studio-400 mt-2 leading-relaxed">
                        {product.description}
                      </p>

                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {product.features.map((feat, i) => (
                          <span key={i} className="text-[10px] bg-white dark:bg-studio-800 text-gray-700 dark:text-studio-300 px-2 py-0.5 rounded-md border border-gray-200 dark:border-studio-700/50">
                            {feat}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Action Button */}
                    <button
                      onClick={() => {
                        onSelectGarment(product.id);
                        onClose();
                      }}
                      className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all active:scale-98 ${
                        isCurrent
                          ? 'bg-emerald-500 hover:bg-emerald-600 text-black font-extrabold'
                          : 'bg-gray-900 dark:bg-studio-800 hover:bg-brand-500 dark:hover:bg-brand-500 text-white hover:shadow-glow-brand'
                      }`}
                    >
                      {isCurrent ? (
                        <>
                          <Check className="size-4" />
                          <span>Currently Editing in 3D</span>
                        </>
                      ) : (
                        <>
                          <Play className="size-3.5 fill-current" />
                          <span>Launch Blank in 3D Studio</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* "Your Brand Deserves Motion" Banner */}
          <div className="relative rounded-3xl bg-gradient-to-r from-brand-500/10 via-indigo-50 to-gray-100 dark:from-brand-600/30 dark:via-indigo-900/40 dark:to-studio-900 border border-brand-500/30 p-8 flex flex-col md:flex-row items-center justify-between gap-6 overflow-hidden">
            <div className="space-y-2 text-center md:text-left">
              <span className="text-[10px] font-extrabold uppercase tracking-widest text-brand-700 dark:text-brand-accent bg-brand-500/15 dark:bg-brand-500/20 px-3 py-1 rounded-full border border-brand-500/30">
                STUDIO UNLOCKED
              </span>
              <h2 className="text-2xl font-black tracking-tight text-gray-900 dark:text-white">Your Brand Deserves Motion</h2>
              <p className="text-xs text-gray-600 dark:text-studio-300 max-w-xl leading-relaxed">
                "I'd recommend GarmentsAddiction to anyone who wants proper 3D mockups without the usual time drain or stress—it's been a genuine time saver."
                <span className="block mt-1 font-semibold text-gray-900 dark:text-white">— Stanislav B · Motion Designer</span>
              </p>
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={() => {
                  onClose();
                  if (onGetStarted) onGetStarted();
                }}
                className="px-6 py-3 rounded-2xl bg-gradient-to-r from-brand-500 to-indigo-600 hover:from-brand-600 hover:to-indigo-700 text-white font-extrabold text-xs shadow-glow-brand flex items-center gap-2 transition-all active:scale-95"
              >
                <span>GET STARTED</span>
                <ArrowRight className="size-4" />
              </button>
            </div>
          </div>

        </div>

      </div>
    </div>
  );
}
